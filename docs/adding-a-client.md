# Adding or debugging a client

This is the procedure that was used to make **Qoder** and **Claude Code** work.
It is written so a future contributor (or a future me) can pick up a new tool,
find the gate that rejects it, and fix it without re-deriving everything.

The short version: **the transport is almost never the problem.** The gateway
rebuilds every upstream header (user agent, session, auth, accept), so a client
that fails while another works is failing because of its **body** — a tool name,
a tool schema, a message shape or a request parameter.

---

## 1. How a request flows

```
client ──► POST /v1/messages ──► lib/transform.js   (Anthropic → OpenAI)
                                     │
                                     ├─ lib/fingerprint.js  (read/shell, <env>, aliases)
                                     ├─ lib/upstream.js     (TLS, session, tunnel, retries)
                                     ▼
                              opencode.ai/inference/v1/chat/completions
                                     │
                              lib/stream.js  (OpenAI SSE → Anthropic SSE / aggregate)
                                     ▼
client ◄── Anthropic SSE / JSON
```

| File | Responsibility | Change it when… |
| --- | --- | --- |
| `lib/upstream.js` | endpoint, TLS cipher list, client UA, session headers, retries | upstream changes identity/transport |
| `lib/fingerprint.js` | `<env>` marker, forced `read`/`shell`, tool-name gates and aliases | a tool name/schema is rejected |
| `lib/transform.js` | message/tool conversion, model resolution, `max_tokens`, `reasoning_content` | Anthropic/OpenAI shapes differ |
| `lib/stream.js` | SSE parsing, Anthropic event writer, non-stream aggregation | response shape/usage/stop reason is wrong |
| `proxy.js` | routes, auth, logging, dashboard API | new endpoint or request-level behaviour |
| `lib/trace.js` | in-memory log entries | what the panel records |
| `lib/ui.js` | dashboard, generated from a Node template literal | panel changes |

---

## 2. Reproduce with full capture

1. Open the dashboard → **تنظیمات** → make sure logging and body capture are on.
2. Trigger the failure in the client once.
3. Open the newest entry in **لاگ درخواست‌ها**:
   - `هدرهای ورودی` — what the client sent
   - `بدنهٔ درخواست کلاینت` — the exact Anthropic/OpenAI body
   - `درخواست به upstream` — our headers and URL
   - `بدنهٔ ارسالی به upstream` — what actually got the 429
   - `دامپ کامل درخواست ناموفق` — path under `logs/failed/…json`
4. If a body is larger than the panel keeps, use the dump. It contains the
   **upstream** body (after conversion) and the upstream response.

> The dump stores the upstream body because that is what upstream judged. The
> panel entry also keeps the **client** body, which is where tool names and
> parameters start their life.

---

## 3. Rule out the transport

Send a tiny request with a known-good body:

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $KEY" \
  -d '{"model":"claude-sonnet-4","max_tokens":8,"messages":[{"role":"user","content":"pong"}]}' \
  http://127.0.0.1:3001/v1/messages
```

- **200** → transport/fingerprint are fine; the problem is in the failing body.
- **429 for every client** → free-lane quota/rate limit, not a gate. Wait for the
  window to reset. (Claude Code retries aggressively; one 429 can become dozens
  of log lines and a large `requestCount`.)
- **426** → stale user agent (`CCOP_UA`).
- **403** → endpoint/headers/session changed upstream; compare
  `lib/upstream.js` with the reference project.

Also verify the upstream headers in the log: UA must be
`opencode/latest/2.0.26/cli`, all four session headers must be present, and
`Authorization` must be `Bearer public`.

---

## 4. Isolate the variable

Use the client body you captured. Test in this order — stop as soon as a result
flips:

| Test | What it proves |
| --- | --- |
| full body | reproduces the failure |
| full body with `tools: []` | system/messages/params vs tools |
| full tools, tiny system + one short user message | tools alone |
| first half of tools / second half | narrows the tool set |
| each half again (bisect) | single tool or pair |
| that tool with a minimal schema | name vs schema |
| that tool with a one-line description | description vs schema |
| rename the tool (`X` → `X_test`) | name-based gate |

Bisect code (run from the repo root, with a generated key):

```js
// probe.js — node probe.js <client-body.json> <candidate-tool.json>
const fs = require('fs');
const KEY = process.env.KEY;                    // sk-ccop-…
const URL = 'http://127.0.0.1:3001/v1/messages'; // Anthropic shape
const client = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));

async function send(label, tools) {
  const body = {
    model: client.model,
    max_tokens: 8,
    stream: false,
    system: client.system,
    messages: client.messages,
    tools
  };
  const res = await fetch(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify(body)
  });
  console.log(label, res.status, tools.map((t) => t.name).join(','));
  await new Promise((r) => setTimeout(r, 800));
  return res.status;
}

async function bisect(tools) {
  if (tools.length === 1) return console.log('CULPRIT', tools[0].name);
  const mid = Math.ceil(tools.length / 2);
  const a = tools.slice(0, mid);
  const b = tools.slice(mid);
  if (await send('A', a) !== 200) return bisect(a);
  if (await send('B', b) !== 200) return bisect(b);
  console.log('no single culprit — likely a pair or a size limit');
}

bisect(client.tools);
```

Notes:

- Use `stream: false` through `/v1/messages` to get a single status code.
- Keep the real `system`/`messages`: the `<env>` marker is appended by the
  gateway, but a different system can change token counts.
- Space requests by ~1s. Large payloads are slower and the free lane can shed
  load (`429 … overloaded`) independently of the gate.
- Test the same subset twice before believing a result.

---

## 5. Classify what you found

| Observation | Class | Fix location |
| --- | --- | --- |
| Fails with all tools, passes without | tools matter | `lib/fingerprint.js` |
| One name fails, renamed copy passes | exact-name gate | `RESERVED_TOOL_ALIASES` |
| Any name containing `X` fails | substring gate | add a regex + alias rule |
| Two names fail together, each alone passes | pair gate | alias both (or one) |
| Fails only with a specific schema/description | content gate | normalise that schema in `transform.js` or fingerprint |
| Fails at a body-size threshold with no tool named | size/token limit | clamp or split (rare) |
| Fails only with `tool_choice: "none"` | upstream rejects `none` | `finalizeChatBody` drops tools instead |
| `400 Model is unavailable` | paid model | model map |
| `429` for everything, including tiny requests | quota | wait, then test again |

Important: a 429 with a **huge** body can be quota/rate limiting rather than a
gate. Always confirm with a tiny request immediately before and after.

---

## 6. Implement the alias

All tool-name fixes live in `lib/fingerprint.js`:

```js
// Exact names
const RESERVED_TOOL_ALIASES = new Map([
  ['Edit', 'edit_client'],
  ['ReportFindings', 'report_findings_client'],
  ['ScheduleWakeup', 'schedule_wakeup_client']
]);

// Substrings
const GATED_TOOL_NAME_RE = /terminal/i;   // → run_command
const GATED_RUN_CODE_RE = /run_code/i;    // → run_script
```

`concealFingerprintToolNames()` rewrites the name and records
`alias → original` in a `Map`. That map is used by:

- `retargetToolChoice()` — an explicit `tool_choice` pointing at the old name
- `aliasHistoryToolCalls()` — previous assistant `tool_calls` in the history
- `restoreToolNames()` — streaming and non-streaming responses (Anthropic
  `tool_use` blocks and OpenAI `tool_calls`), so the client never sees the alias

Rules:

1. The alias must not contain the gated substring. `browser_run_code_unsafe`
   → `browser_run_script_unsafe`; `..._safe` would still contain `run_code` in
   the original prefix and fail.
2. Keep the alias unique (`taken` set) and under 128 characters.
3. Prefer descriptive aliases; the model sees them, and the description/schema
   still explain the tool.
4. Never rename the forced `read`/`shell` definitions themselves.

---

## 7. Verify

1. Unit test in `tests/fingerprint.test.js`: original tool is absent, alias is
   present, `map.get(alias) === original`, and `restoreToolNames()` returns the
   original name.
2. Replay the **full** captured client body (all tools) and confirm `200`.
3. Trigger the real client once and confirm the panel entry is `200` with a
   normal `stop_reason`.
4. Run `npm test` (42+ tests).
5. Commit one gate per commit, with the observed evidence in the message.

---

## 8. Known gates (live-probed 2026-12-04)

| Rule | Evidence | Alias |
| --- | --- | --- |
| Exact `Edit` | `Edit` 429; `edit`, `EditX`, `Write`, `MultiEdit` 200 | `edit_client` |
| Name contains `run_code` | `browser_run_code` 429; `browser_run` 200; `browser_run_script` 200 | `run_script` |
| `ReportFindings` + `ScheduleWakeup` | pair 429; each alone 200; renaming either 200 | both aliased |
| Name contains `terminal` | MCP terminal tools 429 | `run_command` |
| `read` / `shell` name variants | `Read` next to `read` → 429 | `read_client` |
| `tool_choice: "none"` | 403 FreeTierError | never sent |
| Old UA `opencode/1.18.x` | 426 UpgradeRequired | fixed UA |
| Paid model with `Bearer public` | 400 Model is unavailable | model map |

These are upstream quirks, not protocol requirements. They can change; the log
will show it immediately.

---

## 9. Pitfalls

- **`lib/ui.js` is a Node template literal.** Any `\n` meant for the browser's
  JavaScript must be written `\\n`; otherwise Node writes a real newline into a
  string and the whole panel dies with `SyntaxError`, leaving every card on
  “waiting”. After a panel change, load the page in a headless browser and check
  the console (see the CI section below).
- **`CCOP_` prefix.** The host already exports unrelated variables (for example
  `OPENCODE_MODEL`); do not read unprefixed names for new settings.
- **Session.** One stable session per process. A 429/403 drops it; a burst of
  client retries will mint many sessions and can look like a quota problem.
- **Headers are ours.** Client `user-agent`, `x-api-key`, `anthropic-beta`,
  cookies and MCP headers never reach upstream. Do not chase them.
- **Log buffer.** 200 entries in memory, bodies up to 512 KB; restarts clear it.
  Failed requests also land in `logs/failed/`.
- **Stale tabs.** An old dashboard tab keeps its old polling code alive and
  generates `/api/health/upstream` entries every 15 s. Close old tabs before
  concluding the server polls by itself.
- **Quota vs gate.** `429 FreeUsageLimitError` covers both. A 335 KB Claude Code
  payload and a 2 KB request can fail for different reasons; always test small.

---

## 10. Checklist for a new client

- [ ] Reproduced once with full logging/dump
- [ ] Tiny request returns 200 (transport is fine)
- [ ] Failure narrowed to tools (or explicitly to size/system)
- [ ] Culprit name/pair/schema identified with a bisect
- [ ] Alias added in `lib/fingerprint.js` and restored in responses
- [ ] Unit test for the alias + restore
- [ ] Full captured body replays with 200
- [ ] Real client succeeds and shows 200 in the panel
- [ ] README compatibility table updated
- [ ] One commit with the probe evidence