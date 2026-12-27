# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm start` — run the proxy (`node proxy.js`), dashboard at `http://127.0.0.1:3001/`.
- `npm test` — runs `node --test` over the explicit list of test files in `package.json`.
  Every new test file must be added to that list (`package.json` `scripts.test`).
- Single test file: `node --test tests/usage.test.js`; single test by name: `node --test --test-name-pattern="usage" tests/usage.test.js`.
- No build step and no linter. CI (`.github/workflows/ci.yml`) runs `npm test` on Node 18/20/22 and `npm pack --dry-run` on Node 22.

## Project rules (from `.claude/rules/personal/instructions.md`)

- Node.js built-ins only; no runtime dependencies.
- `/api/*` is loopback-only and intentionally unkeyed — it is the panel that manages keys. Chat endpoints (`/v1/messages`, `/v1/chat/completions`, `/v1/messages/count_tokens`) require a key only once at least one key exists.
- Health and model checks run only on click; opening the dashboard must send no upstream request.
- Record changes as bullets under `## Unreleased` in `CHANGELOG.md`. Update `README.md` when behaviour or endpoints change.

## Architecture

The gateway is a compatibility layer, not a generic router. `opencode.ai` gates requests on transport, TLS cipher list, client identity, session headers, a mandatory `<env>` system block, specific tool definitions and reserved tool names. The gateway reproduces all of that and adapts responses back to Anthropic or OpenAI shapes.

Request flow: client → `proxy.js` route → `lib/transform.js` (Anthropic→OpenAI, model resolution) → `lib/fingerprint.js` (`<env>`, forced `read`/`shell`, tool-name aliasing) → `lib/upstream.js` (CONNECT tunnel/local egress proxy, TLS ciphers, session, retries) → upstream SSE → `lib/stream.js` (parsing, Anthropic SSE writer or non-stream aggregation) → client.

- `proxy.js` — HTTP server, route table, auth gate, request logging/trace, safety-classifier short-circuit, usage recording, dashboard/font routes and the `/api/*` panel API. Async handlers must be `await`ed inside the router's `try/catch` (an unawaited rejection killed the server before).
- `lib/config.js` — parses `.env` and `CCOP_*` env vars (real env wins), exposes constants and `BUN_CIPHERS`. All new tunables use the `CCOP_` prefix; invalid numbers fail at startup.
- `lib/upstream.js` — endpoint, TLS identity, session (`ses_…`), HTTP proxy tunnel, overload retries, model catalogue cache.
- `lib/fingerprint.js` — forced `read`/`shell` tool definitions, `<env>` block, and `RESERVED_TOOL_ALIASES` / regex gates. Aliases are recorded in a `Map` and restored on the response by `restoreToolNames()`. See `docs/adding-a-client.md` for the probe/bisect procedure before touching a gate.
- `lib/transform.js` — message/tool/image conversion, `max_tokens` clamping, `tool_choice` normalisation, model mapping, `reasoning_content` placeholder.
- `lib/stream.js` — SSE parsing (UTF-8 safe), `AnthropicStreamWriter`, non-stream aggregation, usage extraction including cache-hit fields.
- `lib/keys.js` — API keys hashed with SHA-256 in `data/keys.json`; plaintext returned once at creation.
- `lib/settings.js` — persisted panel settings (`data/settings.json`): logging/capture switches, model map (exact or `prefix*`), 429 rotation hook.
- `lib/rotation.js` — fire-and-forget hook call on upstream 429 with a cooldown that gates only the hook, never proxying.
- `lib/trace.js` — in-memory 200-entry request log ring buffer; failed requests dump to `logs/failed/`.
- `lib/usage.js` — persisted token/cache ledger (`data/usage.json`): recent events kept raw for 7 days, older events rolled into hourly buckets; local-time bucket alignment; `summary()` handles named ranges (`today`, `yesterday`, …) and granularities `1m`…`month` / `auto`, returning dense zero-filled main series plus per-key/per-model series and key×model breakdown.
- `lib/ui.js` — single-file RTL Persian dashboard (`DASHBOARD_HTML`): inline CSS/JS, canvas charts, no external assets. Vazirmatn fonts are bundled in `assets/fonts/` and served at `/fonts/Vazirmatn-*.woff2` with immutable cache.

Storage: `data/` (keys, settings, usage) and `logs/` are git-ignored and hold runtime state; tests override `CCOP_DATA_DIR` to a temp directory and stub `https.request` so no network is touched.

## Pitfalls

- `lib/ui.js` is a Node template literal. Browser JS `\n` must be written `\\n`; after editing the panel, verify the inline script still parses (e.g. extract the `<script>` body and run `new Function(...)` in Node) or the whole dashboard dies silently.
- Client `user-agent`, auth, cookies and MCP headers never reach upstream; the gateway rebuilds all upstream headers.
- 429 can mean either a quota/rate limit or a body gate; always confirm with a tiny request before bisecting tools.
- Logs and `logs/failed/` contain prompts and code — keep them local and never commit them.
