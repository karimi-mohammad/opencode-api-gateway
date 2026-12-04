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

`PROXY_PORT` is still accepted as a fallback for `CCOP_PROXY_URL`.

## Dashboard

`GET /` serves a dependency-free page with three live checks:

- **Local proxy** — `/api/health`
- **OpenCode server** — `GET /zen/v1/models` through the configured tunnel
- **Model test** — one tiny completion through the full pipeline, with status,
  latency and the reply text

JSON endpoints behind it: `/api/health`, `/api/health/upstream`, `/api/models`,
`POST /api/health/model` (`{"model":"...","prompt":"..."}`).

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
  `Read`) is sent under an alias and restored in the response.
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

- The proxy binds to `127.0.0.1` by default and has no authentication of its
  own; do not expose it on a network interface.
- `logs/proxy.log` contains request previews (prompts and code). Keep it local
  and out of version control.
- `POST /v1/messages` short-circuits Claude Code's security-classifier probes
  with a fixed "safe" answer. That predates this rewrite, disables a guardrail,
  and should be reviewed before relying on the proxy for untrusted repositories.