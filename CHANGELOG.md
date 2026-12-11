# Changelog

## Unreleased

- Fixed the dashboard "test model" button killing the whole server: the handler
  referenced an undefined `requestId`, and the router never awaited async
  handlers, so a failing upstream surfaced as an unhandled rejection and Node
  exited. Requests are now awaited inside the router's `try/catch`, the handler
  receives its request id, and a last-resort `unhandledRejection` logger keeps
  the proxy alive.
- The model test now handles a JSON upstream answer (and a truncated one)
  instead of assuming SSE.

## 2.0.0 — 2026-12-04

First public, client-oriented release.

- Ported the OpenCode v2 request shape from the reference implementation:
  `/inference/v1/chat/completions`, v2 user agent, four session headers, stable
  `ses_…` session and the mandatory `<env>` system marker.
- TLS ClientHello now sends the Bun cipher list, which is what the free lane
  hashes; Node's default list is refused.
- Exact `read`/`shell` tool fingerprints, tool-name collision handling and
  transparent restore of aliased names on responses.
- Neutralised measured tool-name gates: `Edit`, names containing `run_code`,
  `ReportFindings` + `ScheduleWakeup`, names containing `terminal`, and
  `read`/`shell` case variants.
- Rewrote the streaming layer: parallel tool calls, UTF-8-safe chunking, usage
  reporting, non-stream aggregation for both API shapes.
- Added the dashboard: endpoints, API keys, model mapping, request log with full
  headers/params, upstream payload and failed-request dumps.
- Validated end-to-end with **Claude Code** (186 tools, MCP, 335 KB) and
  **Qoder** (29 tools, 99 KB).

## 1.0.0 — 2026-09-18

Initial internal proxy for Claude Code against the Zen lane.