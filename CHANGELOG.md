# Changelog

## Unreleased

## 2.1.0 — 2026-12-27

- Added a **Windows desktop app** (`desktop/`, `scripts/build-desktop.js`):
  a single self-contained `OpenCodeGateway.exe` (WinForms + WebView2, ~85 MB)
  with the Node.js runtime and gateway files embedded as a gzip payload. On
  first launch it extracts to `%LOCALAPPDATA%\OpenCodeGateway\runtime`, picks
  the first free loopback port from 3001, starts the bundled `node.exe
  proxy.js` with `CCOP_DATA_DIR` under `%LOCALAPPDATA%\OpenCodeGateway\data`
  and opens the dashboard in its own WebView2 window. Closing the window calls
  `POST /api/shutdown` so the usage ledger flushes before the process exits.
  No Node.js or npm install is required for end users; `npm start` for Node
  users is unchanged. Build with `npm run desktop:build` (needs .NET SDK 10,
  Windows); `npm run desktop:payload` only rebuilds the embedded payload.
- New gateway hooks used by the desktop host: `CCOP_SHUTDOWN_TOKEN` enables a
  token-protected `POST /api/shutdown` (404 when unset, 403 on a wrong token,
  flushes usage then exits), `CCOP_LOG_DIR` moves the log file, and
  `CCOP_CONSOLE_LOG=0` stops echoing log lines to stdout while the file still
  receives them.
- Added `.github/workflows/release.yml`: on a `v*` tag (or manual dispatch) it
  builds the exe on `windows-latest` and attaches it to the GitHub release.
- Range and chart timeframe are now **independent**: every preset (including
  **امروز** / **دیروز**) or custom range can be paired with 1-minute, 5-minute,
  15-minute, 30-minute, hourly, 6-hour, 12-hour, daily, weekly or monthly
  buckets (or auto). Recent requests are kept as timestamped events for 7 days
  and older ones roll up into hourly buckets, so for example «امروز» at
  «۱۵ دقیقه‌ای» shows one bar per 15-minute slot. Buckets align to local time,
  the main series is zero-filled across the selected range, and per-key /
  per-model charts share the same slots. View the end-of-range slots even when
  idle.
- Expanded the dashboard **token usage panel** into a full analytics view:
  tabs for the overview chart (stacked area by token type over time), a per-key
  timeline with per-key charts and model chips, a key × model breakdown with
  per-key model timelines, and a model comparison view (stacked bars or
  multi-series line). Preset range chips (۱ ساعت through همه/دستی), a timeframe
  selector (auto/hourly/daily/weekly/monthly), key and model filters, a
  tokens vs cache metric toggle, share bars in the summary tables, keyboard
  navigation for tabs/charts, and tooltips with per-point breakdowns. The usage
  API now also returns `seriesByKey`, `seriesByModel`, `byKeyModel` and
  `seriesByKeyModel`, and supports weekly grouping.
- Added the **Vazirmatn** Persian webfont to the dashboard: the Regular, Medium
  and Bold `woff2` files are bundled under `assets/fonts/` (SIL OFL, license in
  `assets/fonts/OFL.txt`) and served locally at `/fonts/Vazirmatn-*.woff2` with
  immutable caching, so the panel keeps working offline and still sends no
  external request. The dashboard body and chart canvas now use Vazirmatn with
  the previous system fonts as fallback.
- Added a **token usage ledger** (`lib/usage.js`, stored in `data/usage.json`)
  that records, per hour and per API key and resolved model, the fresh input
  tokens, output tokens, cache-hit input tokens (`prompt_tokens_details.cached_tokens`,
  `cache_read_input_tokens`, `prompt_cache_hit_tokens`) and cache-write tokens
  reported by the upstream. The dashboard has a new **مصرف توکن‌ها و کش** section
  with totals, cache-hit rate, a stacked bar chart and per-key / per-model
  tables, filterable by preset range (۱ ساعت اخیر up to همهٔ زمان‌ها) or a custom
  date range, served by `GET /api/usage` (and `DELETE /api/usage` to reset).
  Anthropic and OpenAI responses now also pass through `cache_read_input_tokens` /
  `prompt_tokens_details.cached_tokens` when the upstream reports them. Persistence
  is coalesced and flushed on exit, and buckets older than ~6 months are pruned.
- Added a **console logging** switch. The terminal echo can be turned off from
  the dashboard while `logs/proxy.log` keeps every line; `QUIET=1` still
  silences the process entirely.
- Added a **429 rotation hook**: when the upstream answers `429`, the proxy
  sends a plain `GET` to an operator-supplied URL so an external egress proxy
  can swap its exit node. The URL and a cooldown (default 5 s) are set in the
  dashboard, at most one call is made per cooldown window, and the panel has a
  manual test button. The cooldown gates only the hook: normal proxying and
  retries are never delayed while it is active.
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