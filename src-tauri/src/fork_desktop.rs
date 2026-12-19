// MathBoard
// Copyright (C) 2026 Giacomo Bartoloni
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Fork-only desktop features (docs/desktop/FORK.md):
//! - one running app (a second launch focuses it and opens its files),
//! - window size and position remembered between launches,
//! - opening `.mathboard` files from the file manager,
//! - a backup copy of every board as a file in the app's data folder,
//! - secrets (sync key, MyScript keys) in the system keyring,
//! - a native Save dialog for exports,
//! - saving the board and syncing before the app closes, quits or restarts,
//! - signed in-app updates (used by desktop_updates.rs).

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Event asking the board to save and sync now (the app is closing or restarting).
const FLUSH_EVENT: &str = "mathboard-flush-request";
/// Event telling the board that files are waiting in `desktop_take_opened_files`.
const OPEN_FILES_EVENT: &str = "mathboard-open-files";
/// How long closing waits for the board to save and sync.
const FLUSH_TIMEOUT: Duration = Duration::from_secs(8);
/// A locked keyring with no unlock prompt can block forever; the board waits
/// for the secrets before it mounts, so give up and fall back instead.
const KEYRING_TIMEOUT: Duration = Duration::from_secs(5);
/// A stalled connection must not leave the Updates menu stuck for the session.
const UPDATE_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const UPDATE_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const BACKUP_DIR: &str = "board-backups";
const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
const KEYRING_USER: &str = "app-secrets";

#[derive(Default)]
pub struct ForkState {
    /// The board page registered its flush listener.
    flush_ready: AtomicBool,
    pending_flush: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    /// Set once the board was saved, so the next close or exit goes through.
    exit_allowed: AtomicBool,
    /// A close or quit is already saving; later requests wait for it.
    closing: AtomicBool,
    opened_files: Mutex<Vec<PathBuf>>,
    pub(crate) updater_enabled: AtomicBool,
    pub(crate) pending_update: Mutex<Option<tauri_plugin_updater::Update>>,
}

/// Plugins added before upstream's. Single-instance must be the first plugin.
pub fn plugins<R: Runtime>(builder: tauri::Builder<R>, single_instance: bool) -> tauri::Builder<R> {
    let builder = if single_instance {
        builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            queue_files(
                app,
                files_in_args(argv.iter().skip(1).map(String::as_str), Path::new(&cwd)),
            );
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
    } else {
        builder
    };
    builder
        .manage(ForkState::default())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[crate::mcp::settings::WINDOW_LABEL])
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
}

/// Called from upstream's setup hook.
pub fn setup<R: Runtime>(app: &mut tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    let cwd = std::env::current_dir().unwrap_or_default();
    let args: Vec<String> = std::env::args().skip(1).collect();
    queue_files(
        app.handle(),
        files_in_args(args.iter().map(String::as_str), &cwd),
    );
    // Updates are only offered by builds that carry an update key (tools/desktop-fork.mjs).
    let has_updater_config = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|value| value.get("pubkey"))
        .and_then(|value| value.as_str())
        .is_some_and(|key| !key.trim().is_empty());
    if has_updater_config {
        // A bad updater config only costs in-app updates, never the app.
        match app
            .handle()
            .plugin(tauri_plugin_updater::Builder::new().build())
        {
            Ok(()) => app
                .state::<ForkState>()
                .updater_enabled
                .store(true, Ordering::Release),
            Err(error) => eprintln!("In-app updates unavailable: {error}"),
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- closing

/// Asks the board page to save and sync, and waits for it (at most FLUSH_TIMEOUT).
pub async fn flush_board<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<ForkState>();
    if !state.flush_ready.load(Ordering::Acquire) {
        return;
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    if let Ok(mut pending) = state.pending_flush.lock() {
        *pending = Some(sender);
    }
    if app.emit_to("main", FLUSH_EVENT, ()).is_err() {
        return;
    }
    let _ = tokio::time::timeout(FLUSH_TIMEOUT, receiver).await;
}

/// Lets the next close or exit through without another flush.
pub fn allow_exit<R: Runtime>(app: &AppHandle<R>) {
    app.state::<ForkState>()
        .exit_allowed
        .store(true, Ordering::Release);
}

/// The main window's close button: save and sync first, then close.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    if window.label() != "main" {
        return;
    }
    // The MCP settings window only hides when closed, so it can outlive the
    // board window and keep the process alive with nothing on screen. A
    // second launch would then hand off to that process and show nothing.
    // The board window is the app: once it is gone, quit.
    if let tauri::WindowEvent::Destroyed = event {
        let app = window.app_handle();
        allow_exit(app);
        app.exit(0);
        return;
    }
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        let app = window.app_handle().clone();
        if app
            .state::<ForkState>()
            .exit_allowed
            .load(Ordering::Acquire)
        {
            return;
        }
        api.prevent_close();
        if app
            .state::<ForkState>()
            .closing
            .swap(true, Ordering::AcqRel)
        {
            // Already saving: a second click must not cut the first save short.
            return;
        }
        let window = window.clone();
        tauri::async_runtime::spawn(async move {
            flush_board(&app).await;
            allow_exit(&app);
            let _ = window.close();
        });
    }
}

/// Quit from the menu or the keyboard: save and sync first, then exit.
pub fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: &tauri::RunEvent) {
    match event {
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            if app
                .state::<ForkState>()
                .exit_allowed
                .load(Ordering::Acquire)
            {
                return;
            }
            api.prevent_exit();
            if app
                .state::<ForkState>()
                .closing
                .swap(true, Ordering::AcqRel)
            {
                // Already saving: the running close or quit finishes the job.
                return;
            }
            let app = app.clone();
            let code = code.unwrap_or(0);
            tauri::async_runtime::spawn(async move {
                flush_board(&app).await;
                allow_exit(&app);
                app.exit(code);
            });
        }
        // macOS hands opened files to the running app instead of argv.
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        tauri::RunEvent::Opened { urls } => {
            let files = urls
                .iter()
                .filter_map(|url| url.to_file_path().ok())
                .filter(|path| is_board_file(path));
            queue_files(app, files.collect());
        }
        _ => {}
    }
}

/// A reload or new page in the board window has no flush listener until it
/// calls `desktop_flush_ready` again, so closing must not wait for it.
pub fn on_page_load<R: Runtime>(
    webview: &tauri::Webview<R>,
    payload: &tauri::webview::PageLoadPayload<'_>,
) {
    if webview.label() != "main"
        || !matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
    {
        return;
    }
    let state = webview.app_handle().state::<ForkState>();
    state.flush_ready.store(false, Ordering::Release);
    if let Ok(mut pending) = state.pending_flush.lock() {
        // Wakes a close that is waiting on the old page.
        pending.take();
    }
}

#[tauri::command]
pub fn desktop_flush_ready(state: tauri::State<'_, ForkState>) {
    state.flush_ready.store(true, Ordering::Release);
}

#[tauri::command]
pub fn desktop_flush_done(state: tauri::State<'_, ForkState>) {
    if let Some(sender) = state
        .pending_flush
        .lock()
        .ok()
        .and_then(|mut pending| pending.take())
    {
        let _ = sender.send(());
    }
}

// ---------------------------------------------------------------- opening .mathboard files

fn is_board_file(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    (name.ends_with(".mathboard") || name.ends_with(".mathboard.json")) && path.is_file()
}

fn files_in_args<'a>(args: impl Iterator<Item = &'a str>, cwd: &Path) -> Vec<PathBuf> {
    args.filter(|arg| !arg.starts_with('-'))
        .map(|arg| {
            let arg = arg.strip_prefix("file://").unwrap_or(arg);
            let path = PathBuf::from(arg);
            if path.is_absolute() {
                path
            } else {
                cwd.join(path)
            }
        })
        .filter(|path| is_board_file(path))
        .collect()
}

fn queue_files<R: Runtime>(app: &AppHandle<R>, files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    let state = app.state::<ForkState>();
    if let Ok(mut opened) = state.opened_files.lock() {
        opened.extend(files);
    }
    let _ = app.emit_to("main", OPEN_FILES_EVENT, ());
}

#[derive(Serialize)]
pub struct OpenedFile {
    name: String,
    text: String,
}

/// Files the app was asked to open (launch arguments, a second launch, macOS Finder).
#[tauri::command]
pub async fn desktop_take_opened_files(
    state: tauri::State<'_, ForkState>,
) -> Result<Vec<OpenedFile>, String> {
    let paths: Vec<PathBuf> = state
        .opened_files
        .lock()
        .map(|mut files| files.drain(..).collect())
        .unwrap_or_default();
    let mut files = Vec::new();
    for path in paths {
        let size = std::fs::metadata(&path)
            .map(|meta| meta.len())
            .unwrap_or(u64::MAX);
        if size > MAX_FILE_BYTES {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&path) {
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("board.mathboard")
                .to_owned();
            files.push(OpenedFile { name, text });
        }
    }
    Ok(files)
}

// ---------------------------------------------------------------- native Save dialog

/// Shows a Save dialog and writes the text there. Returns false when cancelled.
#[tauri::command]
pub async fn desktop_save_text_file<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    text: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;

    let name: String = name
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | '\0'))
        .take(200)
        .collect();
    let extension = Path::new(&name)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_owned();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file().set_file_name(&name);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    if !extension.is_empty() {
        dialog = dialog.add_filter(extension.to_uppercase(), &[extension.as_str()]);
    }
    dialog.save_file(move |path| {
        let _ = sender.send(path);
    });
    let Some(path) = receiver.await.map_err(|_| "dialog closed".to_owned())? else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    write_atomically(&path, text.as_bytes()).map_err(|error| error.to_string())?;
    Ok(true)
}

fn write_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(".part");
    let temporary = PathBuf::from(temporary);
    std::fs::write(&temporary, bytes)?;
    std::fs::rename(&temporary, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&temporary);
    })
}

// ---------------------------------------------------------------- board backups

/// Board ids are `mb_<uuid>`; anything else could escape the folder.
fn valid_board_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn backup_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(BACKUP_DIR))
}

fn backup_path<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<PathBuf, String> {
    if !valid_board_id(id) {
        return Err("invalid board id".into());
    }
    Ok(backup_dir(app)?.join(format!("{id}.json")))
}

/// Writes one board record (JSON bytes in the request body, id in `x-board-id`).
#[tauri::command]
pub async fn board_backup_write<R: Runtime>(
    app: AppHandle<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-board-id")
        .and_then(|value| value.to_str().ok())
        .ok_or("missing board id")?
        .to_owned();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("board too large".into());
    }
    let path = backup_path(&app, &id)?;
    std::fs::create_dir_all(path.parent().unwrap_or(Path::new(".")))
        .map_err(|error| error.to_string())?;
    write_atomically(&path, bytes).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn board_backup_delete<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    match std::fs::remove_file(backup_path(&app, &id)?) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

/// Every backed-up board record, as JSON text.
#[tauri::command]
pub async fn board_backup_list<R: Runtime>(app: AppHandle<R>) -> Result<Vec<String>, String> {
    let dir = backup_dir(&app)?;
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Ok(Vec::new());
    };
    let mut records = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&path) {
            records.push(text);
        }
    }
    Ok(records)
}

// ---------------------------------------------------------------- secrets in the system keyring

fn keyring_entry<R: Runtime>(app: &AppHandle<R>) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, KEYRING_USER).map_err(|error| error.to_string())
}

/// The app's secrets (one JSON text), or None when nothing is stored yet.
/// Fails when the system has no keyring; the page then keeps secrets as before.
#[tauri::command]
pub async fn desktop_secrets_load<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    let entry = keyring_entry(&app)?;
    with_keyring_timeout(tauri::async_runtime::spawn_blocking(move || {
        match entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }))
    .await
}

async fn with_keyring_timeout<T>(
    task: tauri::async_runtime::JoinHandle<Result<T, String>>,
) -> Result<T, String> {
    match tokio::time::timeout(KEYRING_TIMEOUT, task).await {
        Ok(joined) => joined.map_err(|error| error.to_string())?,
        Err(_) => Err("the system keyring did not answer".to_owned()),
    }
}

/// Stores the app's secrets, or removes them with `None`.
#[tauri::command]
pub async fn desktop_secrets_store<R: Runtime>(
    app: AppHandle<R>,
    value: Option<String>,
) -> Result<(), String> {
    let entry = keyring_entry(&app)?;
    with_keyring_timeout(tauri::async_runtime::spawn_blocking(move || match value {
        Some(value) => entry
            .set_password(&value)
            .map_err(|error| error.to_string()),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        },
    }))
    .await
}

// ---------------------------------------------------------------- updates

/// Checks the signed update feed. None when this build has no update key.
pub async fn check_update<R: Runtime>(
    app: &AppHandle<R>,
) -> Option<Result<Option<String>, String>> {
    use tauri_plugin_updater::UpdaterExt;

    let state = app.state::<ForkState>();
    if !state.updater_enabled.load(Ordering::Acquire) {
        return None;
    }
    let result = match app.updater() {
        Ok(updater) => match tokio::time::timeout(UPDATE_CHECK_TIMEOUT, updater.check()).await {
            Ok(result) => result.map_err(|error| error.to_string()),
            Err(_) => Err("update check timed out".to_owned()),
        },
        Err(error) => Err(error.to_string()),
    };
    Some(result.map(|update| {
        let version = update.as_ref().map(|update| update.version.clone());
        if let Ok(mut pending) = state.pending_update.lock() {
            *pending = update;
        }
        version
    }))
}

pub fn has_pending_update<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<ForkState>()
        .pending_update
        .lock()
        .map(|pending| pending.is_some())
        .unwrap_or(false)
}

/// Downloads and installs the pending update, saves the board, and restarts.
/// `progress` gets the percentage (or None when the size is unknown).
pub async fn install_update<R: Runtime>(
    app: &AppHandle<R>,
    mut progress: impl FnMut(Option<u8>),
) -> Result<(), String> {
    let update = app
        .state::<ForkState>()
        .pending_update
        .lock()
        .ok()
        .and_then(|pending| pending.clone())
        .ok_or("no update")?;
    let mut received: u64 = 0;
    let download = update.download(
        |chunk, total| {
            received += chunk as u64;
            progress(
                total
                    .filter(|total| *total > 0)
                    .map(|total| ((received * 100) / total).min(100) as u8),
            );
        },
        || {},
    );
    let bytes = tokio::time::timeout(UPDATE_DOWNLOAD_TIMEOUT, download)
        .await
        .map_err(|_| "update download timed out".to_owned())?
        .map_err(|error| error.to_string())?;
    // Windows installers close the app themselves, so save before installing.
    flush_board(app).await;
    allow_exit(app);
    if let Err(error) = update.install(bytes) {
        // Still running: closing and quitting must save again.
        app.state::<ForkState>()
            .exit_allowed
            .store(false, Ordering::Release);
        return Err(error.to_string());
    }
    // Installing can wait on a password prompt while the board stays editable.
    app.state::<ForkState>()
        .exit_allowed
        .store(false, Ordering::Release);
    flush_board(app).await;
    allow_exit(app);
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn board_ids_cannot_leave_the_backup_folder() {
        assert!(valid_board_id("mb_3f2a1c9e-1234-4abc-9def-0123456789ab"));
        for id in [
            "",
            "../x",
            "a/b",
            "a\\b",
            "mb_..",
            "x.json",
            &"a".repeat(101),
        ] {
            assert!(!valid_board_id(id), "{id}");
        }
    }

    #[test]
    fn only_existing_board_files_are_opened() {
        let dir = std::env::temp_dir().join(format!("mb-open-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Lesson.mathboard"), "{}").unwrap();
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        let args = [
            "--flag",
            "Lesson.mathboard",
            "notes.txt",
            "missing.mathboard",
        ];
        let files = files_in_args(args.into_iter(), &dir);
        assert_eq!(files, vec![dir.join("Lesson.mathboard")]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
