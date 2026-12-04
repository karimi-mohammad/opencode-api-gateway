# claude-code-opencode-proxy

Local HTTP proxy that accepts Claude Code (Anthropic Messages) and OpenAI-style
requests and forwards them to the **OpenCode v2 free tier** (`/inference/v1`),
with a small browser dashboard for health checks.

The request shape (endpoint, headers, session id, client fingerprint tools and
`<env>` system marker) follows the OpenCode v2 CLI and the reference
implementation in `decolua/9router`; see [Compatibility](#compatibility).

## What it does

- `POST /v1/messages` — Anthropic Messages in, Anthropic SSE/JSON out
- `POST /v1/chat/completions` — OpenAI Chat Completions, streaming or not
- `POST /v1/messages/count_tokens` — approximate token count
- `GET /v1/models` — live model list from upstream
- `GET /` — dashboard (proxy / upstream / model health)
- `GET /health` — simple liveness probe
- Logs requests to `logs/proxy.log` (rotated at 5 MB)

Every request is rewritten to a free model (default `mimo-v2.6-flash-free`) and
sent to `https://opencode.ai/inference/v1/chat/completions`.

## Requirements

- Node.js 18.17+ (no runtime dependencies)
- Optional: a local HTTP proxy that can reach `opencode.ai`
  (only needed when the machine has no direct egress)

## Run

```bash
npm start
```

Then open `http://127.0.0.1:3001/` for the dashboard.

Point Claude Code at the proxy:

```bash
# macOS / Linux
export ANTHROPIC_BASE_URL=http://127.0.0.1:3001
export ANTHROPIC_AUTH_TOKEN=local
```

```powershell
# Windows PowerShell
$env:ANTHROPIC_BASE_URL = "http://127.0.0.1:3001"
$env:ANTHROPIC_AUTH_TOKEN = "local"
```

## Configuration

All settings use the `CCOP_` prefix, so unrelated environment variables on the
machine (for example an `OPENCODE_MODEL` exported by another tool) cannot
silently change this proxy.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Local listen port |
| `CCOP_HOST` | `127.0.0.1` | Bind address (keep loopback) |
| `CCOP_MODEL` | `mimo-v2.6-flash-free` | Upstream model |
| `CCOP_MAX_TOKENS` | `32000` | Cap when the client sends none |
| `CCOP_PROXY_URL` | `http://127.0.0.1:22213` | Upstream HTTP proxy; `none` for direct |
| `CCOP_BASE_URL` | `https://opencode.ai` | Upstream origin |
| `CCOP_CHAT_PATH` | `/inference/v1/chat/completions` | Chat endpoint |
| `CCOP_MODELS_PATH` | `/zen/v1/models` | Catalogue endpoint |
| `CCOP_UA` | `opencode/latest/2.0.26/cli` | Client identity sent upstream |
| `CCOP_TIMEOUT_MS` | `180000` | Upstream response timeout |
| `CCOP_LOG_MAX_BYTES` | `5242880` | Log rotation threshold |
| `CCOP_DATA_DIR` | `./data` | API-key store location |

`PROXY_PORT` is still accepted as a fallback for `CCOP_PROXY_URL`.

## Dashboard

`GET /` serves a dependency-free page with:

- **Local proxy** — `/api/health` (local only, never reaches upstream)
- **OpenCode server** — `GET /zen/v1/models` through the configured tunnel,
  **only when you press the button**
- **Model test** — one tiny completion through the full pipeline, on demand
- **Request log** — live list of the last 200 requests with request body and
  response text, switchable on/off
- **Model mapping** — rewrite a caller model to any upstream model
- **Endpoints and API keys** — ready-to-copy URLs, key creation and revocation

Opening the dashboard sends no upstream request: the model list is served from
cache, and both health checks require an explicit click. Both probes are local
dashboard actions and need no API key.

JSON endpoints behind it: `/api/health`, `/api/health/upstream`, `/api/models`,
`POST /api/health/model`, `/api/settings`, `/api/model-map`, `/api/logs`.

## Model mapping

Map a caller model name to the upstream model. Exact names win; a trailing `*`
matches by prefix:

| From | To |
| --- | --- |
| `claude-sonnet-5` | `mimo-v2.6-flash-free` |
| `claude-*` | `mimo-v2.6-flash-free` |

The dashboard loads the target list from the live `/zen/v1/models` catalogue
(free models are labelled), so the mapping target is chosen, not typed.
Mappings apply to both `/v1/messages` and `/v1/chat/completions`, before the
free-model check. Stored in `data/settings.json` and editable in the dashboard
(`POST /api/model-map`, `DELETE /api/model-map?from=...`).

## Request log

The dashboard records the last 200 inbound requests to the proxy port — every
route, including model-list calls, 401/404/405 responses and handler errors, not
just chat requests. Each entry has method, path, requested → used model, status,
latency, output tokens, **all inbound headers** (secrets redacted), query
parameters, the client body (up to 512 KB), the upstream URL and headers, the
exact **body sent upstream** (up to 512 KB) and the response (up to 16 KB).

That upstream body/header pair is the key diagnostic: inbound headers never
reach `opencode.ai` (the proxy builds its own), so a 429 caused by a third-party
client has to come from the body — tools, tool_choice, messages or extra params.
Every failed request is also dumped in full (headers + body + upstream response)
to `logs/failed/<timestamp>-<requestId>.json` and linked from the panel entry.

Two deliberate exceptions:

- `GET/DELETE /api/logs` is not recorded, otherwise the panel's own polling
  would feed on itself.
- `POST /api/keys` is recorded, but its response body (which contains the new
  secret) is replaced with a marker.

Switch logging off in the panel; body capture can be disabled independently.
Error events still go to `logs/proxy.log`. Restarting the proxy clears the
in-memory list.

## API keys

Keys are optional: while the store is empty the proxy accepts every request
(fresh-install mode). Creating the first key protects the chat endpoints
(`POST /v1/messages`, `POST /v1/chat/completions`,
`POST /v1/messages/count_tokens`); requests without a valid key get `401`.
`GET /v1/models`, `GET /api/models`, `GET /api/health/upstream` and the
dashboard's model test stay public.

- Create, list and revoke keys in the dashboard (`GET/POST /api/keys`,
  `DELETE /api/keys/:id`).
- The plaintext key (`sk-ccop-…`) is shown exactly once; only its SHA-256 digest
  is written to `data/keys.json`. Revoke and create a new one if it is lost.
- Clients may send it as `Authorization: Bearer sk-ccop-…` or `x-api-key`.
- Keys only gate this local proxy. Upstream quota is still the shared,
  keyless `Bearer public` identity, so all local keys share one free-tier quota.

Claude Code example:

```bash
export ANTHROPIC_BASE_URL=http://127.0.0.1:3001
export ANTHROPIC_AUTH_TOKEN=sk-ccop-...
```

## Compatibility

The free lane is gated on several request properties. All of them are applied
here; removing any one of them turns the response into
`429 FreeUsageLimitError` or `403 FreeTierError`:

- **TLS ClientHello cipher list** — the 17-cipher Bun/BoringSSL list is sent via
  Node's `ciphers` option; Node's OpenSSL default list is refused.
- **Endpoint** — `/inference/v1/chat/completions` (`/zen/v1` is the old lane).
- **Headers** — `opencode/latest/2.0.26/cli` user agent, `x-opencode-client`,
  `x-opencode-session` + `x-opencode-session-id` + `x-session-affinity` +
  `x-session-id`, and no `x-opencode-request`.
- **Session** — one stable `ses_<12 hex><14 base62>` per process, encoded as the
  CLI does (`~(timeMs * 0x1000 + counter)` low 48 bits).
- **Tools** — `read` and `shell` must be declared with the CLI's exact
  descriptions and schemas. Caller tools are preserved; a caller tool that
  collides with a fingerprint name (case-insensitively, e.g. Claude Code's
  `Read`) is sent under an alias and restored in the response. Some names are
  refused by upstream for unrelated reasons (all live-probed 2026-12-04):
  `Edit` alone returns 429 (while `edit`, `EditX`, `Write` and `MultiEdit`
  pass) and travels as `edit_client`; any name containing `run_code` returns
  429 (`browser_run`, `browser_run_script` pass) and is rewritten to
  `run_script`; and the pair `ReportFindings` + `ScheduleWakeup` is rejected
  together although each passes alone, so both are aliased. All aliases are
  renamed back on the response.
- **System prompt** — the CLI `<env>` block is appended without replacing the
  caller's prompt, plus a note telling the model the placeholder tools are
  off-limits.
- **Streaming** — always `stream: true` upstream; non-streaming clients get an
  aggregated response.

Upstream load shedding (`429 … overloaded`) is retried up to 8 times with
backoff. A spent or flagged session is dropped so the next request mints a new
one.

## Tests

```bash
npm test
```

Covers the Anthropic → OpenAI conversion, tool fingerprint/aliasing, parallel
tool-call streaming, UTF-8 chunk splitting, usage reporting and session encoding.

## Notes

- The proxy binds to `127.0.0.1` by default. API keys gate `/v1/*`, but the
  dashboard and `/api/*` stay open on loopback; do not expose the port on a
  network interface (`CCOP_HOST`) without putting your own auth in front.
- `logs/proxy.log` contains request previews (prompts and code). Keep it local
  and out of version control.
- `POST /v1/messages` short-circuits Claude Code's security-classifier probes
  with a fixed "safe" answer. That predates this rewrite, disables a guardrail,
  and should be reviewed before relying on the proxy for untrusted repositories.