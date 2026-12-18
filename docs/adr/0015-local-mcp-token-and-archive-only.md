<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# 0015. Local MCP access token per On period; agents archive, people delete

- Status: Accepted
- Date: 2026-12-17
- Amends: ADR 0011 "Security consequences" (no local client admission) and ADR 0013 decision 3 (agent `boards.delete` kept for compatibility).

## Context

ADR 0011 accepted that, while Local MCP is On, any process that can reach the
loopback port may read, edit or delete boards. On a shared or school computer,
or with untrusted local software, that is more access than a person expects
when they switch MCP on for one assistant. Separately, the agent command
`boards.delete({ confirm: true })` physically removes a board with no Trash,
so one wrong tool call by an assistant destroys a lesson.

## Decision

1. Each time Local MCP is turned On, the native host generates a fresh random
   token (two UUID v4 values, 244 bits from the OS random source, 64 hex
   characters). It lives only in memory with the running listener.
2. The admission gate refuses (HTTP 403, no `WWW-Authenticate` challenge so
   clients do not start OAuth discovery) any request without exactly one
   `Authorization: Bearer <token>` header carrying the current token,
   compared in constant time. Host/Origin/path/enablement checks are
   unchanged and run first.
3. Turning MCP Off drops the listener and its token, so a token copied
   before Off never works after the next On.
4. The settings window shows the token next to the URL with **Copy token**
   and **Copy Claude Code command**. `--mathboard-mcp-http` adds `token` to
   its stdout startup record.
5. On Off, after the broker has revoked pending board requests, the native
   host waits up to one second for admitted POST responses to finish
   before stopping the listener. Found in the installed acceptance test:
   cutting the SSE response of an in-flight screenshot made the MCP SDK
   client wait 30 s for its own timeout; with the drain it gets
   `permission_denied` immediately.
6. `boards.delete` is removed from the shared agent command registry, the
   native MCP allowlist, the generated tool schemas and discovery. Agents can
   archive; permanent deletion stays a human action in the Boards dialog
   (Move to Trash, then Permanently delete). The workspace service keeps its
   delete operation for the UI.

## Consequences

- Clients must be reconfigured after each On. Claude Code, VS Code, Cursor
  and the MCP SDKs all support custom HTTP headers.
- A process that can read the user's client configuration or the settings
  window can still use the token; this is admission control, not sandboxing.
- Agent workflows that relied on `boards.delete` must archive instead.
  Object-level `delete`, `deleteMany` and `clear` remain (undoable).
