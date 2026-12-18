// MathBoard
//
// Copyright (C) 2026 Giacomo Bartoloni
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
// Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.

//! Loopback-only MCP Streamable HTTP transport. No MCP state is stored in the board WebView.

use crate::mcp::board_bridge::{BoardRequestBroker, McpReadLease};
use crate::mcp::contract::ToolCall;
use crate::mcp::ipc_client::read_reply_result;
use crate::mcp::ipc_protocol::IpcCommand;
use crate::mcp::native as mcp_native;
use crate::mcp::server::{MathBoardMcpServer, McpReadBackend, McpReadError, McpReadReceipt};
use bytes::Bytes;
use http_body_util::{BodyExt, Full, combinators::BoxBody};
use hyper::{
    Request, Response, StatusCode,
    body::Incoming,
    header::{AUTHORIZATION, HOST, HeaderMap, ORIGIN},
    service::{Service, service_fn},
};
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    service::TowerToHyperService,
};
use rmcp::transport::streamable_http_server::{
    StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
};
use std::{
    convert::Infallible,
    io,
    net::TcpListener,
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    task::{Context, Poll},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use tokio_util::sync::CancellationToken;

const LOOPBACK_HOST: &str = "127.0.0.1";
pub const PREFERRED_PORT: u16 = 43179;

fn endpoint_for(port: u16) -> String {
    format!("http://{LOOPBACK_HOST}:{port}/mcp")
}

/// A fresh access token for one On period: 244 bits from the OS random source
/// (two UUID v4 values), as 64 lowercase hex characters. Turning MCP Off drops
/// it, so a token copied earlier stops working once MCP is turned On again.
fn new_access_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// Compare without exiting at the first different byte.
fn same_token(given: &[u8], expected: &[u8]) -> bool {
    if given.len() != expected.len() {
        return false;
    }
    given
        .iter()
        .zip(expected)
        .fold(0u8, |diff, (a, b)| diff | (a ^ b))
        == 0
}

/// Accept only `Authorization: Bearer <token>` with the token of this On period.
fn bearer_matches(headers: &HeaderMap, token: &str) -> bool {
    let mut values = headers.get_all(AUTHORIZATION).iter();
    let (Some(value), None) = (values.next(), values.next()) else {
        return false;
    };
    let Ok(value) = value.to_str() else {
        return false;
    };
    let Some((scheme, given)) = value.split_once(' ') else {
        return false;
    };
    scheme.eq_ignore_ascii_case("bearer") && same_token(given.trim().as_bytes(), token.as_bytes())
}

/// Keep the successful bound socket; checking and then rebinding would race.
fn bind_first_available(start_port: u16) -> io::Result<(TcpListener, u16)> {
    for port in start_port..=u16::MAX {
        match TcpListener::bind((LOOPBACK_HOST, port)) {
            Ok(listener) => return Ok((listener, port)),
            Err(error) if error.kind() == io::ErrorKind::AddrInUse => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AddrInUse,
        "No available loopback MCP HTTP port at or above the preferred port",
    ))
}
const MAX_HTTP_BODY: usize = 64 * 1024;
const MAX_CONNECTIONS: usize = 16;
const HTTP_HEADER_TIMEOUT: Duration = Duration::from_secs(5);
/// Upper bound on how long Off waits for revoked tool calls to send their answer.
const OFF_DRAIN_TIMEOUT: Duration = Duration::from_secs(1);

/// Counts admitted POST responses that have not finished sending.
struct InFlightGuard(Arc<AtomicUsize>);

impl InFlightGuard {
    fn new(count: &Arc<AtomicUsize>) -> Self {
        count.fetch_add(1, Ordering::SeqCst);
        Self(count.clone())
    }
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// A response body that keeps its request counted until Hyper has sent it all
/// (or the connection is gone). Tool results stream as SSE, so the handler
/// returns long before the answer is written.
struct TrackedBody<B> {
    inner: B,
    _guard: InFlightGuard,
}

impl<B: hyper::body::Body + Unpin> hyper::body::Body for TrackedBody<B> {
    type Data = B::Data;
    type Error = B::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<hyper::body::Frame<Self::Data>, Self::Error>>> {
        Pin::new(&mut self.inner).poll_frame(cx)
    }

    fn is_end_stream(&self) -> bool {
        self.inner.is_end_stream()
    }

    fn size_hint(&self) -> hyper::body::SizeHint {
        self.inner.size_hint()
    }
}

fn http1_builder(timeout: Duration) -> hyper::server::conn::http1::Builder {
    let mut builder = hyper::server::conn::http1::Builder::new();
    builder.timer(TokioTimer::new());
    builder.header_read_timeout(timeout);
    builder
}

#[derive(Clone)]
struct NativeAppBackend(tauri::AppHandle);

impl McpReadBackend for NativeAppBackend {
    type Lease = McpReadLease;

    async fn visible_methods(&self) -> Vec<&'static str> {
        self.0.state::<BoardRequestBroker>().mcp_visible_methods()
    }

    async fn read(&self, call: ToolCall) -> Result<McpReadReceipt<Self::Lease>, McpReadError> {
        let app = self.0.clone();
        tokio::task::spawn_blocking(move || {
            let broker = app.state::<BoardRequestBroker>();
            read_reply_result(mcp_native::dispatch(&app, &broker, IpcCommand::Read(call)))
        })
        .await
        .map_err(|_| McpReadError::Unavailable)?
    }

    async fn lease_valid(&self, lease: &Self::Lease) -> bool {
        self.0.state::<BoardRequestBroker>().mcp_lease_valid(lease)
    }

    async fn release_lease(&self, lease: Self::Lease) {
        self.0
            .state::<BoardRequestBroker>()
            .mcp_release_lease(&lease);
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Gate {
    Admitted,
    /// Not enabled, wrong path, browser Origin or wrong Host.
    Forbidden,
    /// Everything else is right but the access token is missing or outdated.
    TokenRequired,
}

/// Native enablement, strict loopback Host/Origin checks and the per-On access
/// token form the local MCP gate. The token keeps other local programs and
/// users of this machine from driving the board without the person's consent.
fn admit(headers: &HeaderMap, path: &str, enabled: bool, bound_host: &str, token: &str) -> Gate {
    if !enabled || path != "/mcp" || headers.contains_key(ORIGIN) {
        return Gate::Forbidden;
    }
    if headers.get(HOST).and_then(|value| value.to_str().ok()) != Some(bound_host) {
        return Gate::Forbidden;
    }
    if !bearer_matches(headers, token) {
        return Gate::TokenRequired;
    }
    Gate::Admitted
}

fn denied(gate: Gate) -> Response<BoxBody<Bytes, Infallible>> {
    // No WWW-Authenticate challenge: MCP clients would start OAuth discovery.
    // The token comes from the MathBoard Local MCP settings window instead.
    let (status, body): (_, &'static [u8]) = match gate {
        Gate::TokenRequired => (
            StatusCode::FORBIDDEN,
            b"MathBoard Local MCP: missing or outdated access token. Copy the current token from Local MCP settings.\n",
        ),
        _ => (StatusCode::FORBIDDEN, b""),
    };
    Response::builder()
        .status(status)
        .header("Cache-Control", "no-store")
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(Full::new(Bytes::from_static(body)).boxed())
        .expect("valid denial response")
}

async fn serve(
    socket: TcpListener,
    app: tauri::AppHandle,
    shutdown: CancellationToken,
    bound_host: String,
    token: Arc<str>,
    in_flight: Arc<AtomicUsize>,
) -> io::Result<()> {
    let listener = tokio::net::TcpListener::from_std(socket)?;
    let settings = StreamableHttpServerConfig::default()
        .with_allowed_hosts([bound_host.clone()])
        .enforce_origin_validation()
        .with_max_request_body_bytes(MAX_HTTP_BODY)
        .with_json_response(true)
        .with_cancellation_token(shutdown.child_token());

    let service = TowerToHyperService::new(StreamableHttpService::new(
        {
            let app = app.clone();
            move || Ok(MathBoardMcpServer::new(NativeAppBackend(app.clone())))
        },
        Arc::new(LocalSessionManager::default()),
        settings,
    ));
    let slots = Arc::new(tokio::sync::Semaphore::new(MAX_CONNECTIONS));
    loop {
        let accept = tokio::select! {
            biased;
            _ = shutdown.cancelled() => break,
            accept = listener.accept() => accept,
        };
        let (stream, _) = accept?;
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let service = service.clone();
        let app = app.clone();
        let bound_host = bound_host.clone();
        let token = token.clone();
        let in_flight = in_flight.clone();
        tokio::spawn(async move {
            let _slot = slot;
            let handler = service_fn(move |request: Request<Incoming>| {
                let service = service.clone();
                let app = app.clone();
                let bound_host = bound_host.clone();
                let token = token.clone();
                let in_flight = in_flight.clone();
                async move {
                    let enabled = app.state::<BoardRequestBroker>().mcp_status().enabled;
                    let gate = admit(
                        request.headers(),
                        request.uri().path(),
                        enabled,
                        &bound_host,
                        &token,
                    );
                    if gate != Gate::Admitted {
                        return Ok::<_, Infallible>(denied(gate));
                    }
                    // Only POSTs carry tool calls; the standalone GET stream stays open by design.
                    let guard = (request.method() == hyper::Method::POST)
                        .then(|| InFlightGuard::new(&in_flight));
                    let response = service
                        .call(request)
                        .await
                        .unwrap_or_else(|never| match never {});
                    let response = match guard {
                        Some(guard) => response.map(|inner| {
                            TrackedBody {
                                inner,
                                _guard: guard,
                            }
                            .boxed()
                        }),
                        None => response,
                    };
                    Ok::<_, Infallible>(response)
                }
            });
            let _ = http1_builder(HTTP_HEADER_TIMEOUT)
                .serve_connection(TokioIo::new(stream), handler)
                .await;
        });
    }
    Ok(())
}

struct RunningHttp {
    shutdown: CancellationToken,
    worker: JoinHandle<()>,
    port: u16,
    token: Arc<str>,
    in_flight: Arc<AtomicUsize>,
}

impl RunningHttp {
    pub fn start(app: tauri::AppHandle) -> io::Result<Self> {
        let (listener, port) = bind_first_available(PREFERRED_PORT)?;
        listener.set_nonblocking(true)?;
        let bound_host = format!("{LOOPBACK_HOST}:{port}");
        let token: Arc<str> = new_access_token().into();
        let served_token = token.clone();
        let in_flight = Arc::new(AtomicUsize::new(0));
        let served_in_flight = in_flight.clone();
        let shutdown = CancellationToken::new();
        let cancel = shutdown.clone();
        let (started, ready) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("mathboard-mcp-http".into())
            .spawn(move || {
                let runtime = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build();
                match runtime {
                    Ok(runtime) => {
                        // The bound listener is already exclusive; report readiness
                        // only after Tokio has accepted the socket.
                        let result = runtime.block_on(async {
                            let listener = tokio::net::TcpListener::from_std(listener);
                            if listener.is_err() {
                                return Err(io::Error::other("MCP HTTP listener unavailable"));
                            }
                            let listener = listener?;
                            started.send(Ok(())).ok();
                            let socket = listener.into_std()?;
                            serve(
                                socket,
                                app,
                                cancel,
                                bound_host,
                                served_token,
                                served_in_flight,
                            )
                            .await
                        });
                        if result.is_err() {
                            eprintln!("Local MCP HTTP service stopped.");
                        }
                    }
                    Err(_) => {
                        started
                            .send(Err(io::Error::other("MCP HTTP runtime unavailable")))
                            .ok();
                    }
                }
            })?;
        match ready.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(Self {
                shutdown,
                worker,
                port,
                token,
                in_flight,
            }),
            Ok(Err(error)) => {
                shutdown.cancel();
                let _ = worker.join();
                Err(error)
            }
            Err(_) => {
                shutdown.cancel();
                let _ = worker.join();
                Err(io::Error::other("MCP HTTP listener startup timed out"))
            }
        }
    }

    fn shutdown(self) -> io::Result<()> {
        // The caller has already revoked MCP in the broker, so every pending
        // board request has been answered with an error. Give those answers a
        // moment to reach their clients: a Streamable HTTP client treats a
        // stream cut before the response as resumable and would otherwise
        // wait for its own timeout.
        let deadline = Instant::now() + OFF_DRAIN_TIMEOUT;
        while self.in_flight.load(Ordering::SeqCst) > 0 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        self.shutdown.cancel();
        self.worker
            .join()
            .map_err(|_| io::Error::other("MCP HTTP worker panicked"))
    }
}

/// Native MCP On/Off owns actual socket and RMCP session lifetimes.
pub struct LocalMcpHttpServer {
    app: tauri::AppHandle,
    running: Mutex<Option<RunningHttp>>,
}

impl LocalMcpHttpServer {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self {
            app,
            running: Mutex::new(None),
        }
    }

    pub fn is_running(&self) -> bool {
        self.running
            .lock()
            .expect("MCP HTTP lifecycle lock poisoned")
            .as_ref()
            .is_some_and(|running| !running.worker.is_finished())
    }

    /// Report exactly the URL of the running listener, never a preferred-port guess.
    pub fn endpoint(&self) -> Option<String> {
        self.running
            .lock()
            .expect("MCP HTTP lifecycle lock poisoned")
            .as_ref()
            .filter(|running| !running.worker.is_finished())
            .map(|running| endpoint_for(running.port))
    }

    /// The access token of the running listener; a new one each time MCP is turned On.
    pub fn token(&self) -> Option<String> {
        self.running
            .lock()
            .expect("MCP HTTP lifecycle lock poisoned")
            .as_ref()
            .filter(|running| !running.worker.is_finished())
            .map(|running| running.token.to_string())
    }

    pub fn set_enabled(&self, broker: &BoardRequestBroker, enabled: bool) -> io::Result<()> {
        // Serialize concurrent On/Off commands and the permission epoch.
        let mut running = self
            .running
            .lock()
            .expect("MCP HTTP lifecycle lock poisoned");
        if !enabled {
            // Revoke queued work before waiting for HTTP writers to stop.
            let old_epoch = broker.mcp_status().grant_epoch;
            broker.mcp_set_enabled(false);
            let epoch = broker.mcp_status().grant_epoch;
            if old_epoch != epoch {
                // A write already dispatched to IndexedDB may have an unknown outcome.
                let _ = self.app.emit_to(
                    "main",
                    "mathboard-board-cancel",
                    serde_json::json!({"epoch": epoch, "revokeAll": true}),
                );
            }
            if let Some(worker) = running.take() {
                worker.shutdown()?;
            }
            return Ok(());
        }

        if running
            .as_ref()
            .is_some_and(|worker| worker.worker.is_finished())
        {
            broker.mcp_set_enabled(false);
            if let Some(worker) = running.take() {
                worker.shutdown()?;
            }
        }
        if running.is_none() {
            // Bind only when requested, falling forward on occupied local ports.
            *running = Some(RunningHttp::start(self.app.clone())?);
        }
        broker.mcp_set_enabled(true);
        Ok(())
    }

    pub fn shutdown(&self, broker: &BoardRequestBroker) -> io::Result<()> {
        self.set_enabled(broker, false)
    }
}

impl Drop for LocalMcpHttpServer {
    fn drop(&mut self) {
        if let Ok(mut running) = self.running.lock() {
            if let Some(worker) = running.take() {
                let _ = worker.shutdown();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn admitted(headers: &HeaderMap, path: &str, enabled: bool, bound_host: &str) -> bool {
        admit(headers, path, enabled, bound_host, TEST_TOKEN) == Gate::Admitted
    }

    const TEST_TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn local_gate_requires_native_enablement_exact_host_and_no_browser_origin() {
        let mut headers = HeaderMap::new();
        let bound_host = format!("{LOOPBACK_HOST}:{}", PREFERRED_PORT + 1);
        headers.insert(HOST, bound_host.parse().unwrap());
        headers.insert(
            AUTHORIZATION,
            format!("Bearer {TEST_TOKEN}").parse().unwrap(),
        );
        assert!(admitted(&headers, "/mcp", true, &bound_host));
        assert!(!admitted(&headers, "/mcp", false, &bound_host));
        assert!(!admitted(&headers, "/other", true, &bound_host));
        headers.insert(ORIGIN, "https://malicious.example".parse().unwrap());
        assert!(!admitted(&headers, "/mcp", true, &bound_host));
        headers.remove(ORIGIN);
        headers.insert(HOST, "attacker.example".parse().unwrap());
        assert!(!admitted(&headers, "/mcp", true, &bound_host));
        headers.insert(
            HOST,
            format!("{LOOPBACK_HOST}:{PREFERRED_PORT}").parse().unwrap(),
        );
        assert!(!admitted(&headers, "/mcp", true, &bound_host));
        headers.remove(HOST);
        assert!(!admitted(&headers, "/mcp", true, &bound_host));
    }

    #[test]
    fn local_gate_requires_the_current_bearer_token() {
        let bound_host = format!("{LOOPBACK_HOST}:{PREFERRED_PORT}");
        let with_auth = |value: Option<&str>| {
            let mut headers = HeaderMap::new();
            headers.insert(HOST, bound_host.parse().unwrap());
            if let Some(value) = value {
                headers.insert(AUTHORIZATION, value.parse().unwrap());
            }
            admit(&headers, "/mcp", true, &bound_host, TEST_TOKEN)
        };
        assert_eq!(with_auth(None), Gate::TokenRequired);
        assert_eq!(
            with_auth(Some(&format!("Bearer {TEST_TOKEN}"))),
            Gate::Admitted
        );
        assert_eq!(
            with_auth(Some(&format!("bearer {TEST_TOKEN}"))),
            Gate::Admitted
        );
        assert_eq!(with_auth(Some(TEST_TOKEN)), Gate::TokenRequired);
        assert_eq!(
            with_auth(Some(&format!("Basic {TEST_TOKEN}"))),
            Gate::TokenRequired
        );
        assert_eq!(with_auth(Some("Bearer ")), Gate::TokenRequired);
        assert_eq!(
            with_auth(Some(&format!("Bearer {}", &TEST_TOKEN[1..]))),
            Gate::TokenRequired
        );
        let previous = new_access_token();
        assert_eq!(
            with_auth(Some(&format!("Bearer {previous}"))),
            Gate::TokenRequired
        );
        // Two Authorization headers are ambiguous and refused.
        let mut headers = HeaderMap::new();
        headers.insert(HOST, bound_host.parse().unwrap());
        headers.append(
            AUTHORIZATION,
            format!("Bearer {TEST_TOKEN}").parse().unwrap(),
        );
        headers.append(AUTHORIZATION, "Bearer other".parse().unwrap());
        assert_eq!(
            admit(&headers, "/mcp", true, &bound_host, TEST_TOKEN),
            Gate::TokenRequired
        );
        // A wrong Host is still refused before the token is considered.
        let mut headers = HeaderMap::new();
        headers.insert(HOST, "attacker.example".parse().unwrap());
        assert_eq!(
            admit(&headers, "/mcp", true, &bound_host, TEST_TOKEN),
            Gate::Forbidden
        );
    }

    #[test]
    fn tracked_response_counts_until_the_body_is_gone() {
        let count = Arc::new(AtomicUsize::new(0));
        let body = TrackedBody {
            inner: Full::new(Bytes::from_static(b"ok")),
            _guard: InFlightGuard::new(&count),
        };
        assert_eq!(count.load(Ordering::SeqCst), 1);
        drop(body);
        assert_eq!(count.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn every_on_period_gets_a_new_unguessable_token() {
        let first = new_access_token();
        let second = new_access_token();
        assert_eq!(first.len(), 64);
        assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(first, second);
    }

    #[test]
    fn stopping_runtime_closes_a_real_hyper_keep_alive_connection() {
        use std::io::{Read, Write};
        use std::net::TcpStream;

        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        socket.set_nonblocking(true).unwrap();
        let address = socket.local_addr().unwrap();
        let shutdown = CancellationToken::new();
        let cancel = shutdown.clone();
        let (started, ready) = mpsc::sync_channel(1);
        let worker = thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(async move {
                let listener = tokio::net::TcpListener::from_std(socket).unwrap();
                let (stream, _) = listener.accept().await.unwrap();
                tokio::spawn(async move {
                    let handler = service_fn(|_: Request<Incoming>| async {
                        Ok::<_, Infallible>(Response::new(Full::new(Bytes::from_static(b"ok"))))
                    });
                    let _ = http1_builder(HTTP_HEADER_TIMEOUT)
                        .serve_connection(TokioIo::new(stream), handler)
                        .await;
                });
                started.send(()).unwrap();
                cancel.cancelled().await;
            });
            // Dropping the runtime also drops active Hyper response writers.
        });
        let mut client = TcpStream::connect(address).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        client
            .write_all(b"GET /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        ready.recv_timeout(Duration::from_secs(2)).unwrap();
        let mut reply = Vec::new();
        loop {
            let mut chunk = [0u8; 512];
            let size = client.read(&mut chunk).unwrap();
            assert!(size > 0, "HTTP handler closed before responding");
            reply.extend_from_slice(&chunk[..size]);
            if let Some(end) = reply.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                if reply.len() >= end + 4 + 2 {
                    break;
                }
            }
        }
        assert!(String::from_utf8_lossy(&reply).contains("200 OK"));
        assert!(reply.ends_with(b"ok"));
        RunningHttp {
            shutdown,
            worker,
            port: address.port(),
            token: TEST_TOKEN.into(),
            in_flight: Arc::new(AtomicUsize::new(0)),
        }
        .shutdown()
        .unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut buf = [0u8; 1];
        match client.read(&mut buf) {
            Ok(0) => {}
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::ConnectionReset
                        | io::ErrorKind::ConnectionAborted
                        | io::ErrorKind::BrokenPipe
                ) => {}
            outcome => panic!("Expected EOF or peer reset, got {outcome:?}"),
        }
        assert!(TcpStream::connect(address).is_err());
    }

    #[test]
    fn idle_headers_expire_and_healthy_clients_regain_all_connection_slots() {
        use std::io::{Read, Write};
        use std::net::TcpStream;
        use std::time::Instant;

        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let slots = Arc::new(tokio::sync::Semaphore::new(MAX_CONNECTIONS));
            let free = slots.clone();
            let task = tokio::spawn(async move {
                loop {
                    let (stream, _) = listener.accept().await.unwrap();
                    let Ok(permit) = free.clone().try_acquire_owned() else {
                        continue;
                    };
                    tokio::spawn(async move {
                        let _permit = permit;
                        let handler = service_fn(|_: Request<Incoming>| async {
                            Ok::<_, Infallible>(Response::new(Full::new(Bytes::from_static(b"ok"))))
                        });
                        let _ = http1_builder(Duration::from_millis(300))
                            .serve_connection(TokioIo::new(stream), handler)
                            .await;
                    });
                }
            });
            let idle: Vec<_> = (0..MAX_CONNECTIONS)
                .map(|_| TcpStream::connect(addr).unwrap())
                .collect();
            let until = Instant::now() + Duration::from_secs(2);
            while slots.available_permits() != 0 && Instant::now() < until {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert_eq!(slots.available_permits(), 0);
            tokio::time::sleep(Duration::from_millis(500)).await;
            assert_eq!(slots.available_permits(), MAX_CONNECTIONS);
            let response = tokio::task::spawn_blocking(move || {
                let mut socket = TcpStream::connect(addr).unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                socket
                    .write_all(b"GET /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
                    .unwrap();
                let mut text = String::new();
                socket.read_to_string(&mut text).unwrap();
                text
            })
            .await
            .unwrap();
            assert!(response.contains("200 OK") && response.ends_with("ok"));
            drop(idle);
            task.abort();
        });
    }

    #[test]
    fn occupied_port_uses_next_available_loopback_port() {
        let owner = TcpListener::bind("127.0.0.1:0").unwrap();
        let occupied = owner.local_addr().unwrap().port();
        if occupied == u16::MAX {
            return;
        }
        let (listener, selected) = bind_first_available(occupied).unwrap();
        assert!(selected > occupied);
        assert_eq!(listener.local_addr().unwrap().port(), selected);
        assert_eq!(
            listener.local_addr().unwrap().ip().to_string(),
            LOOPBACK_HOST
        );
        assert_eq!(
            endpoint_for(selected),
            format!("http://{LOOPBACK_HOST}:{selected}/mcp")
        );
    }

    #[test]
    fn occupied_last_port_fails_closed() {
        if let Ok(owner) = TcpListener::bind((LOOPBACK_HOST, u16::MAX)) {
            let error = bind_first_available(u16::MAX).unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::AddrInUse);
            drop(owner);
        }
    }
}
