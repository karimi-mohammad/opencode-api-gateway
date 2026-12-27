# OpenCode API Gateway

A local, dependency-free HTTP gateway that makes **Claude Code** and **Qoder**
work against the **OpenCode v2 free tier** — and speaks OpenAI Chat Completions
for any other tool that can point at a custom base URL.

It is not a generic LLM router: it is a compatibility layer. Upstream gates
requests on the TLS ClientHello, client identity, session shape, a mandatory
`<env>` system marker, specific tool definitions and a handful of reserved tool
names. This gateway reproduces all of that and adapts the responses back to the
Anthropic/OpenAI shape the caller expects.

```
Claude Code ─┐
Qoder ───────┼─► 127.0.0.1:3001 ─► rewrite + fingerprint ─► opencode.ai/inference/v1
OpenAI SDK ──┘        │                                          (free lane)
                      └─ dashboard, request log, model map, API keys
```

## Supported clients

| Client | Endpoint | Validated |
| --- | --- | --- |
| **Claude Code** | `POST /v1/messages` | Yes — 186 tools incl. MCP, 335 KB payload |
| **Qoder** | `POST /v1/messages` | Yes — 29 tools, 99 KB payload |
| OpenAI SDK / compatible tools | `POST /v1/chat/completions` | Streaming and non-streaming |

Both Anthropic clients are validated end-to-end, including tool calls, parallel
tool calls, tool results and multi-turn history. Any other Anthropic- or
OpenAI-shaped client should work, but is not covered by tests yet — see
[`docs/adding-a-client.md`](docs/adding-a-client.md).

## Features

- Anthropic Messages ↔ OpenAI Chat Completions conversion (tools, tool results,
  images, usage, stop reasons)
- Streaming with correct Anthropic SSE events, parallel tool-call blocks and
  UTF-8-safe chunk parsing
- OpenCode v2 fingerprint: endpoint, user agent, session headers, stable
  `ses_…` session, `<env>` marker, `read`/`shell` tools, Bun TLS cipher list
- Tool-name gate neutralisation with transparent restore on the response
- Model mapping (exact or `*` prefix) with targets chosen from the live catalogue
- Optional API keys for the chat endpoints (SHA-256 at rest)
- Request log with headers, query params, client body, upstream URL, upstream
  headers, exact upstream body and the response — plus full dumps of failures
- Dashboard with local proxy, upstream and model checks (manual only)
- No runtime dependencies; Node.js built-ins only

## Requirements

- Node.js **18.17+** (developed on Node 24) — only for `npm start`; the desktop
  exe bundles its own Node runtime
- Outbound access to `opencode.ai`
- Optional: a local HTTP proxy (for machines that need one), e.g.
  `http://127.0.0.1:22211`
- Windows desktop exe only: Windows 10/11 x64 and the Microsoft Edge WebView2
  Runtime (preinstalled on Windows 10/11; the installer is available from
  Microsoft if missing)

## Install and run

### Windows desktop app (exe)

Download `OpenCodeGateway.exe` from the
[Releases](https://github.com/karimi-mohammad/opencode-api-gateway/releases)
page and double-click it. No Node.js, npm or installer is needed:

- The exe is self-contained (WinForms + WebView2) and embeds the gateway
  files and a Node.js runtime. On first launch it extracts them to
  `%LOCALAPPDATA%\OpenCodeGateway\runtime`; later launches reuse that copy.
- It picks the first free loopback port from `3001` (so a second instance
  lands on `3002`, etc.), starts the gateway on `127.0.0.1` only, and opens
  the dashboard in its own window.
- Data (keys, settings, usage ledger, logs) lives in
  `%LOCALAPPDATA%\OpenCodeGateway\data` — not in the repo.
- Closing the window asks the gateway to shut down cleanly (`POST
  /api/shutdown` with a per-launch token) so the usage ledger is flushed.
- Links that leave the dashboard open in the system browser. The status strip
  has reload, copy URL and a toggleable log panel.
- The WebView2 profile is stored in `%LOCALAPPDATA%\OpenCodeGateway\webview`.

The desktop host sets `CCOP_DATA_DIR`, `CCOP_LOG_DIR`, `CCOP_SHUTDOWN_TOKEN`
and `CCOP_CONSOLE_LOG=0` for the gateway process. Env vars you set yourself
(e.g. `CCOP_PROXY_URL`, `CCOP_MODEL`, `PORT`) are passed through the normal
`CCOP_*` mechanism. To use a local egress proxy with the exe, set
`CCOP_PROXY_URL` before launching (or in `.env` next to the exe).

Build the exe from source on Windows (needs .NET SDK 10 and Node.js; the build
embeds whichever `node.exe` runs the script, or pass `--node`):

```powershell
npm run desktop:build     # node scripts/build-desktop.js --publish
# -> dist/desktop/OpenCodeGateway.exe
```

`npm run desktop:payload` rebuilds only `build/desktop/payload.bin` (the
embedded container) without running `dotnet publish`. The release workflow
(`.github/workflows/release.yml`) runs the full build on a `v*` tag and
attaches the exe to the GitHub release.

### From source (Node.js)

```bash
git clone https://github.com/karimi-mohammad/opencode-api-gateway.git
cd opencode-api-gateway
npm start
```

Then open <http://127.0.0.1:3001/> for the dashboard.

```powershell
# Windows, with a local egress proxy
$env:CCOP_PROXY_URL = "http://127.0.0.1:22211"
npm start
```

## Client setup

### Claude Code

```bash
export ANTHROPIC_BASE_URL=http://127.0.0.1:3001
export ANTHROPIC_AUTH_TOKEN=sk-ccop-...   # only needed after creating a key
```

```powershell
$env:ANTHROPIC_BASE_URL = "http://127.0.0.1:3001"
$env:ANTHROPIC_AUTH_TOKEN = "sk-ccop-..."
```

### Qoder

Point Qoder's Anthropic/Claude-compatible provider at
`http://127.0.0.1:3001` and use any non-empty key (or a generated
`sk-ccop-…` once keys are enabled). Qoder sends `claude-sonnet-4`; map it to a
free model in the dashboard if you want to pin a specific one.

### OpenAI SDK

```python
from openai import OpenAI
client = OpenAI(base_url="http://127.0.0.1:3001/v1", api_key="sk-ccop-...")
print(client.chat.completions.create(model="anything", messages=[{"role": "user", "content": "hi"}]))
```

## Endpoints

| Method | Path | Purpose | Auth |
| --- | --- | --- | --- |
| POST | `/v1/messages` | Anthropic Messages (Claude Code, Qoder) | key |
| POST | `/v1/chat/completions` | OpenAI Chat Completions | key |
| POST | `/v1/messages/count_tokens` | Approximate token count | key |
| GET | `/v1/models` | Live model catalogue | public |
| GET | `/` | Dashboard | public |
| GET | `/health` | Liveness | public |
| GET | `/api/health`, `/api/health/upstream` | Dashboard probes | public |
| GET | `/api/models` | Catalogue for the panel | public |
| POST | `/api/health/model` | Model test (real completion) | public |
| GET/POST | `/api/keys` | List / create keys | public (loopback) |
| DELETE | `/api/keys/:id` | Revoke a key | public (loopback) |
| GET/POST | `/api/settings` | Logging and model map | public (loopback) |
| POST/DELETE | `/api/model-map` | Add / remove a mapping | public (loopback) |
| GET/DELETE | `/api/logs` | Request log / clear | public (loopback) |
| GET | `/api/usage` | Token/cache usage by range, key or model | public (loopback) |
| DELETE | `/api/usage` | Reset the usage ledger | public (loopback) |
| POST | `/api/shutdown` | Flush and exit (desktop host only) | `X-Shutdown-Token` |

“key” means a key is required **once at least one key exists**. `/api/*` is
loopback-only by default and intentionally not keyed, because it is the panel
that manages the keys.

## Dashboard

`GET /` serves a small RTL Persian dashboard (no build step, no external assets):

- **Local proxy** — uptime, port, default model
- **OpenCode server** — models catalogue through the configured tunnel
- **Model test** — one tiny real completion, status/latency/text
- **Endpoints and keys** — copyable URLs, key creation and revocation
- **Request log** — every inbound request with full detail (see below)
- **Persian UI font** — the dashboard bundles Vazirmatn (Regular/Medium/Bold)
  under `assets/fonts/` and serves it locally at `/fonts/Vazirmatn-*.woff2`
  (immutable cache), so no external request is made
- **Token usage & cache** — a full analytics panel with overview, per-key
  timeline, key × model breakdown and model comparison views; range chips
  (today, yesterday, hour, 6h, 12h, day, 3d, week, 2w, month, year, all or
  custom) and a separate timeframe selector (auto, 1m/5m/15m/30m, hour, 6h,
  12h, day, week, month) so a range can be inspected at any resolution (e.g.
  today in 15-minute slots); recent events are kept for 7 days and older usage
  rolls up hourly, bucketed by local time; key/model filters and token-type /
  cache metrics
- **Settings** — panel/console logging switches, model mapping with targets
  from the live list, and the 429 rotation hook

Health and model checks run **only when you click**; opening the panel sends no
upstream request.

### Log output

Two independent switches:

- **Request log** (`logging`) — record requests in the dashboard and log file.
  Turning it off keeps error lines in `logs/proxy.log` but records nothing else.
- **Console echo** (`consoleLogging`) — print log lines to the terminal. The
  log file is always written; this only controls the process output. Set
  `QUIET=1` to silence the process regardless of the setting.

### 429 rotation hook

When the upstream answers `429`, the proxy can call your own endpoint once to
rotate the egress:

- Set **آدرس هوک** to an absolute `http(s)://` URL and a cooldown in seconds in
  the dashboard, then save. Leaving it empty disables the hook. Default: **5**
  seconds.
- The proxy sends a plain `GET` to that URL, fire-and-forget, on the first `429`.
- The cooldown gates **the hook only**. Normal proxying is never paused or
  delayed while it runs: every request keeps flowing to the upstream as usual,
  retries included. The window just decides whether the next `429` may send
  another rotation `GET`.
- During the window further `429`s send **no** request; once it expires the next
  `429` calls the hook again. A hook that fails still waits out the same window,
  so a broken endpoint is never hammered.
- **آزمایش هوک** fires it immediately (bypassing the cooldown) so you can verify
  the endpoint, and shows the returned status code.

Stored in `data/settings.json` next to the other panel settings.

## Configuration

All settings use the `CCOP_` prefix so unrelated environment variables on the
machine cannot change this proxy. `PORT` and `PROXY_PORT` remain for convenience.

Settings are read from the process environment, and a `.env` file next to
`proxy.js` is parsed at startup (real environment variables always win). Numeric
values are validated: a typo aborts startup instead of silently disabling the
setting it was meant to configure.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Local listen port |
| `CCOP_HOST` | `127.0.0.1` | Bind address |
| `CCOP_MODEL` | `mimo-v2.6-flash-free` | Default upstream model |
| `CCOP_MAX_TOKENS` | `32000` | Cap when the client sends none |
| `CCOP_CLIENT` | `cli` | Client token inside the upstream UA |
| `CCOP_PROXY_URL` | `http://127.0.0.1:22211` | Egress proxy; `none` for direct |
| `CCOP_BASE_URL` | `https://opencode.ai` | Upstream origin |
| `CCOP_CHAT_PATH` | `/inference/v1/chat/completions` | Upstream chat path |
| `CCOP_MODELS_PATH` | `/zen/v1/models` | Catalogue path |
| `CCOP_UA` | `opencode/latest/2.0.26/cli` | Client identity sent upstream |
| `CCOP_TIMEOUT_MS` | `180000` | Upstream response timeout |
| `CCOP_TUNNEL_TIMEOUT_MS` | `20000` | Proxy CONNECT timeout |
| `CCOP_OVERLOAD_ATTEMPTS` | `8` | Retries for `429 … overloaded` |
| `CCOP_SESSION_TTL_MS` | `1800000` | Stable session lifetime |
| `CCOP_DATA_DIR` | `./data` | Keys and settings |
| `CCOP_LOG_DIR` | `./logs` | Directory for `proxy.log` |
| `CCOP_SHUTDOWN_TOKEN` | *(empty)* | Enables `POST /api/shutdown`; required `X-Shutdown-Token` value. Unset = endpoint is 404 |
| `CCOP_CONSOLE_LOG` | *(unset)* | `0` stops echoing log lines to stdout (the log file still gets them) |
| `CCOP_MAX_BODY_BYTES` | `33554432` | Largest accepted request body |
| `CCOP_MAX_TRACE_BODY` | `524288` | Body bytes kept in the panel log |
| `CCOP_LOG_MAX_BYTES` | `5242880` | Log rotation threshold |
| `CCOP_ENV_FILE` | `./.env` | Alternative env file to load |

See [`.env.example`](.env.example) for a copy-paste template.

## API keys

Keys are optional: while the store is empty the proxy accepts every request.
Creating the first key protects `POST /v1/messages`,
`POST /v1/chat/completions` and `POST /v1/messages/count_tokens`; requests
without a valid key get `401`. Model catalogue, health probes and the dashboard
stay public.

- Create/list/revoke in the dashboard or via `/api/keys`.
- The plaintext (`sk-ccop-…`) is shown **once**; only its SHA-256 digest is
  stored in `data/keys.json`.
- Clients may send `Authorization: Bearer …` or `x-api-key`.
- Keys only gate the local proxy. Upstream still uses the shared keyless
  `Bearer public` identity, so every local key shares the same free-tier quota.

## Model mapping

Map a caller model to a free upstream model. Exact names win; a trailing `*`
matches by prefix:

| From | To |
| --- | --- |
| `claude-sonnet-5` | `mimo-v2.6-flash-free` |
| `claude-*` | `deepseek-v4.1-flash-free` |

Mappings apply to both endpoints, before the free-model check. Targets are
picked from the live `/zen/v1/models` catalogue in the dashboard. Stored in
`data/settings.json`.

## Request log and failed dumps

Every inbound request to the proxy port is recorded (except `GET/DELETE
/api/logs`, which would feed on itself). Each entry carries:

- method, path, status, latency, output tokens
- all client headers (`authorization`, `x-api-key`, `cookie` → `[REDACTED]`)
- query parameters
- client body up to 512 KB
- the exact upstream URL, headers and body (after mapping, tool injection and
  `<env>`)
- response text up to 16 KB (chat responses as text, not raw SSE)
- declared tool names, `tool_choice`, body size

Any upstream failure is also written **in full** to
`logs/failed/<timestamp>-<requestId>.json`, and the panel links the file.
`POST /api/keys` responses are redacted because they contain a secret.

Logging can be switched off, and body capture independently.

## OpenCode v2 compatibility

The free lane rejects requests that do not look like the OpenCode CLI. All of
the following are applied by the gateway; removing one turns the response into
`403 FreeTierError` or `429 FreeUsageLimitError`:

| Gate | What the gateway does |
| --- | --- |
| TLS ClientHello | Sends the 17-cipher Bun/BoringSSL list via Node `ciphers`; OpenSSL's default list is refused |
| Endpoint | `/inference/v1/chat/completions` (`/zen/v1` is the old lane) |
| Client identity | `opencode/latest/2.0.26/cli`, `x-opencode-client`, no `x-opencode-request` |
| Session | One stable `ses_<12 hex><14 base62>`; also sends `x-opencode-session-id`, `x-session-affinity`, `x-session-id` |
| System prompt | Appends the CLI `<env>` block without replacing the caller's prompt |
| Fingerprint tools | Declares `read` and `shell` with the CLI's exact descriptions and schemas |
| Streaming | Always `stream: true` upstream; non-stream callers get an aggregate |
| Load shedding | Retries `429 … overloaded` up to 8 times with backoff; drops a spent session |

### Tool-name gates (live-probed 2026-12-04)

Some names are rejected for reasons unrelated to schema. They travel under an
alias and the caller's spelling is restored on the response:

| Rule | Observed behaviour | Alias |
| --- | --- | --- |
| Exact `Edit` | 429; `edit`, `EditX`, `Write`, `MultiEdit` pass | `edit_client` |
| Name contains `run_code` | 429; `browser_run`, `browser_run_script` pass | `run_script` |
| `ReportFindings` + `ScheduleWakeup` together | 429; each alone passes | `report_findings_client`, `schedule_wakeup_client` |
| Name contains `terminal` | 429 | `run_command` |
| `read`/`shell` case variants (e.g. `Read`) | 429 | `read_client` |

Other known upstream responses:

- old client UA (`opencode/1.18.x`) → `426 UpgradeRequired`
- paid/unknown model under `Bearer public` → `400 Model is unavailable`
- `tool_choice: "none"` → `403 FreeTierError` (the gateway never sends it)

## Adding another client

If a new tool fails with 429 while others work, the cause is almost always in
the **body** (tools, tool choice, history), not the headers: the gateway
rebuilds all upstream headers itself. The full reproduction and bisect procedure
lives in [`docs/adding-a-client.md`](docs/adding-a-client.md) — it explains which
file to change, how to find the offending tool, and how to verify the fix.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `429 FreeUsageLimitError` with one client only | A tool-name/schema gate — see the doc above |
| `429` with every client | Free-lane quota or rate limit; wait for the window to reset |
| `400 Model is unavailable` | A paid/unknown model was requested; map it to a free one |
| `426 UpgradeRequired` | Stale user agent; update `CCOP_UA` |
| `502 Bad Gateway` | Egress proxy down or wrong `CCOP_PROXY_URL` |
| `401` after creating a key | Client is not sending `Authorization`/`x-api-key` |
| Panel shows no data | Open the browser console; the inline script is generated from `lib/ui.js` |
| Repeated `/api/health/upstream` entries | A stale browser tab still running an old build; close it |

## Security

- Binds to `127.0.0.1` by default. Do not expose the port publicly.
- Keys are hashed at rest, but the dashboard/API are intentionally unkeyed on
  loopback because they manage the keys.
- The request log contains prompts, code and tool output — keep `logs/` local;
  it is git-ignored.
- TLS verification is always enabled, even if the parent environment sets
  `NODE_TLS_REJECT_UNAUTHORIZED=0`.

## Tests

```bash
npm test
```

88 tests cover transform, fingerprint/aliasing, streaming (parallel tool calls,
UTF-8 splits, usage), session encoding, keys, settings, the HTTP server, the
429 rotation hook (cooldown, failures, dashboard API), the usage ledger, and
the desktop payload container plus the `/api/shutdown` hook.

## Project layout

```
proxy.js              HTTP server, routes, handlers, dashboard API
lib/config.js         env (CCOP_*), constants, cipher list
lib/upstream.js       CONNECT tunnel, TLS identity, session, retries, catalogue
lib/fingerprint.js    read/shell tools, <env>, tool-name gates and aliases
lib/transform.js      Anthropic ↔ OpenAI, model resolution, limits
lib/stream.js         SSE parser, Anthropic writer, aggregation
lib/keys.js           API keys (SHA-256 at rest)
lib/settings.js       logging switches, model map, 429 rotation hook
lib/rotation.js       rotation hook call + cooldown
lib/trace.js          in-memory request log ring buffer
lib/usage.js          persisted per-key/model token & cache ledger (events + hourly roll-up)
lib/ui.js             dashboard HTML/JS (generated template — see docs)
assets/fonts/         bundled Vazirmatn woff2 files + OFL license
desktop/              WinForms + WebView2 host for the Windows exe (.NET 10)
scripts/              desktop payload builder + `dotnet publish` wrapper
tests/                node:test suites
docs/                 adding a client, publishing
```

## License

ISC — see [LICENSE](LICENSE).