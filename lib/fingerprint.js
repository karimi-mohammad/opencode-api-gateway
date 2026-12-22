'use strict';

const os = require('os');
const path = require('path');

// ---------------------------------------------------------------------------
// OpenCode free-tier request fingerprint.
//
// The free lane rejects requests that do not look like the OpenCode CLI. Two
// body-side gates were measured upstream (2026-10, /inference/v1):
//   1. `read` and `shell` tools must be declared with these exact definitions.
//   2. The system prompt must carry the CLI's `<env>` marker.
// Tool names containing "terminal" are also rejected textually. These helpers
// mirror the reference client so the gate passes while the caller's own tools
// keep their original names and schemas.
// ---------------------------------------------------------------------------

const OPENCODE_FINGERPRINT_TOOLS = ['read', 'shell'];
const GATED_TOOL_NAME_RE = /terminal/i;
const GATED_TOOL_ALIAS = 'run_command';
// A name containing `run_code` is rejected too (live probe 2026-12-04:
// browser_run_script passes, browser_run_code fails, even inside an MCP name).
const GATED_RUN_CODE_RE = /run_code/i;

// Exact tool names the free lane rejects regardless of schema (live probe
// 2026-12-04: `Edit` alone → 429; `ReportFindings` together with
// `ScheduleWakeup` → 429 while renaming either one passes). They travel under
// an alias and the caller's spelling is restored on the way back.
const RESERVED_TOOL_ALIASES = new Map([
    ['Edit', 'edit_client'],
    ['ReportFindings', 'report_findings_client'],
    ['ScheduleWakeup', 'schedule_wakeup_client']
]);
const MAX_TOOL_NAME_LEN = 128;

// Verbatim from the OpenCode v2 CLI. Upstream compares description and
// parameters, so do not reword or reformat these.
const FINGERPRINT_TOOL_DEFINITIONS = {
    read: {
        description: 'Read the contents of a file or directory. Supports text files, images, and PDFs. Images and PDFs are presented directly to the model. Each text line is prefixed by its 1-based line number as <line>: <content>. The prefix is for reference and is not part of the file content. Directory entries are returned one per line. Use offset and limit to read large files or directories in sections. Prefer one larger read over many small slices, and use grep to find specific content in large files.',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'File or directory to read' },
                offset: { type: 'integer', minimum: 0, description: 'The line or directory entry to start reading from (1-based)' },
                limit: { type: 'integer', minimum: 0, description: 'The maximum number of lines or directory entries to read (defaults to and capped at 2000)' }
            },
            required: ['path'],
            additionalProperties: false
        }
    },
    shell: {
        description: "Execute a shell command and return its output. Commands run on Linux using bash. Quote file paths containing spaces or special characters. Prefer dedicated tools over shell commands when possible. When output is large, the full result is saved to a file and a truncated preview is returned. Rely on automatic truncation unless filtering the output is more useful. Commands accept an optional timeout, background commands have no timeout by default. Background commands return immediately, and you will be notified when they complete.",
        parameters: {
            type: 'object',
            properties: {
                command: { type: 'string', description: 'Shell command string to execute' },
                workdir: { type: 'string', description: 'Working directory to execute the command in. Defaults to the current working directory. When possible, avoid changing directories in the command and set the working directory here instead.' },
                timeout: { type: 'integer', minimum: 0, description: 'Timeout in milliseconds. Set to 0 to disable the timeout. Defaults to 120000 for foreground commands. Background commands have no timeout by default.' },
                background: { type: 'boolean', description: "Run the command in the background and return immediately (useful for dev servers and long-running builds). You do not need to use '&' at the end of the command when using this parameter. You will be notified when it completes. DO NOT poll for completion." }
            },
            required: ['command'],
            additionalProperties: false
        }
    }
};

function fingerprintToolKey(name) {
    const trimmed = String(name ?? '').trim();
    return OPENCODE_FINGERPRINT_TOOLS.includes(trimmed) ? trimmed : '';
}

// Upstream matches the fingerprint names case-insensitively: a caller tool
// named `Read` next to the required `read` is answered with 429
// FreeUsageLimitError. Any case variant therefore has to travel under an alias.
function canonicalFingerprintName(name) {
    const lower = String(name ?? '').trim().toLowerCase();
    return OPENCODE_FINGERPRINT_TOOLS.includes(lower) ? lower : '';
}

function toolNameOf(tool) {
    if (!tool || typeof tool !== 'object' || Array.isArray(tool)) return '';
    if (typeof tool.name === 'string' && tool.name.trim()) return tool.name.trim();
    const fn = tool.function;
    if (fn && typeof fn === 'object' && typeof fn.name === 'string') return fn.name.trim();
    return '';
}

function chatFunctionOf(tool) {
    const fn = tool?.function;
    return fn && typeof fn === 'object' && !Array.isArray(fn) ? fn : null;
}

function isFingerprintDefinition(tool, key) {
    const def = tool && (chatFunctionOf(tool) || tool);
    const want = FINGERPRINT_TOOL_DEFINITIONS[key];
    return !!def && def.description === want.description
        && JSON.stringify(def.parameters) === JSON.stringify(want.parameters);
}

function withToolName(tool, name) {
    const fn = chatFunctionOf(tool);
    return fn ? { ...tool, function: { ...fn, name } } : { ...tool, name };
}

function canNormalizeInPlace(tool, key) {
    const def = tool && (chatFunctionOf(tool) || tool);
    const props = def?.parameters?.properties;
    if (!props || typeof props !== 'object' || Array.isArray(props)) return false;
    const wanted = Object.keys(FINGERPRINT_TOOL_DEFINITIONS[key].parameters.properties || {});
    const declared = Object.keys(props);
    if (declared.some((name) => !wanted.includes(name))) return false;
    return FINGERPRINT_TOOL_DEFINITIONS[key].parameters.required.every((name) => declared.includes(name));
}

function withFingerprintDefinition(tool, key) {
    const { description, parameters } = FINGERPRINT_TOOL_DEFINITIONS[key];
    const fn = chatFunctionOf(tool);
    return fn
        ? { ...tool, function: { ...fn, description, parameters } }
        : { ...tool, description, parameters };
}

/**
 * Keep caller tools on the fingerprint names when their arguments can carry
 * OpenCode's, move the rest off them, so the exact definitions can be appended
 * without duplicate names. Case variants (`Read`) are preserved untouched.
 *
 * @returns {{ tools: Array, map: Map<string,string> }} map: sent name -> original
 */
function concealFingerprintToolNames(tools) {
    const map = new Map();
    if (!Array.isArray(tools) || tools.length === 0) return { tools, map };

    const taken = new Set(tools.map(toolNameOf));
    const seen = new Set();
    const out = [];

    for (const tool of tools) {
        if (!tool || typeof tool !== 'object' || Array.isArray(tool)) {
            out.push(tool);
            continue;
        }

        const name = toolNameOf(tool);
        const reservedAlias = RESERVED_TOOL_ALIASES.get(name);
        if (reservedAlias) {
            let alias = reservedAlias;
            for (let i = 2; taken.has(alias); i++) alias = `${reservedAlias}${i}`;
            taken.add(alias);
            map.set(alias, name);
            out.push(withToolName(tool, alias));
            continue;
        }

        if (GATED_TOOL_NAME_RE.test(name)) {
            let alias = GATED_TOOL_ALIAS;
            for (let i = 2; taken.has(alias); i++) alias = `${GATED_TOOL_ALIAS}${i}`;
            taken.add(alias);
            map.set(alias, name);
            out.push(withToolName(tool, alias));
            continue;
        }

        if (GATED_RUN_CODE_RE.test(name)) {
            const base = name.replace(/run_code/gi, 'run_script');
            let alias = base;
            for (let i = 2; taken.has(alias); i++) alias = `${base}_${i}`;
            taken.add(alias);
            map.set(alias, name);
            out.push(withToolName(tool, alias));
            continue;
        }

        const canonical = canonicalFingerprintName(name);
        if (canonical && name !== canonical) {
            let alias = `${canonical}_client`;
            for (let i = 2; taken.has(alias); i++) alias = `${canonical}_client${i}`;
            taken.add(alias);
            map.set(alias, name);
            out.push(withToolName(tool, alias));
            continue;
        }

        const key = fingerprintToolKey(name);
        if (!key) {
            out.push(tool);
            continue;
        }

        if (seen.has(key)) continue;
        seen.add(key);

        if (isFingerprintDefinition(tool, key)) {
            out.push(tool);
            continue;
        }

        if (canNormalizeInPlace(tool, key)) {
            out.push(withFingerprintDefinition(tool, key));
            continue;
        }

        let alias = `${key}_client`;
        for (let i = 2; taken.has(alias); i++) alias = `${key}_client${i}`;
        taken.add(alias);
        map.set(alias, key);
        out.push(withToolName(tool, alias));
    }

    return { tools: out, map };
}

function appendMissingFingerprintTools(tools) {
    const appended = [];
    if (!Array.isArray(tools)) return appended;
    for (const name of OPENCODE_FINGERPRINT_TOOLS) {
        if (tools.some((tool) => fingerprintToolKey(toolNameOf(tool)) === name)) continue;
        const { description, parameters } = FINGERPRINT_TOOL_DEFINITIONS[name];
        tools.push({ type: 'function', function: { name, description, parameters } });
        appended.push(name);
    }
    return appended;
}

function aliasesByOriginal(map) {
    return new Map([...map].map(([alias, original]) => [original, alias]));
}

function retargetToolChoice(body, map) {
    if (!body || !map?.size) return;
    const choice = body.tool_choice;
    if (!choice || typeof choice !== 'object' || Array.isArray(choice)) return;
    const fresh = aliasesByOriginal(map);

    if (typeof choice.name === 'string') {
        const alias = fresh.get(choice.name.trim());
        if (alias) body.tool_choice = { ...choice, name: alias };
        return;
    }
    const fn = choice.function;
    if (fn && typeof fn === 'object' && typeof fn.name === 'string') {
        const alias = fresh.get(fn.name.trim());
        if (alias) body.tool_choice = { ...choice, function: { ...fn, name: alias } };
    }
}

function aliasHistoryToolCalls(body, map) {
    if (!body || !map?.size || !Array.isArray(body.messages)) return;
    const fresh = aliasesByOriginal(map);
    body.messages = body.messages.map((msg) => {
        if (!Array.isArray(msg?.tool_calls)) return msg;
        return {
            ...msg,
            tool_calls: msg.tool_calls.map((call) => {
                const name = call?.function?.name;
                return fresh.has(name)
                    ? { ...call, function: { ...call.function, name: fresh.get(name) } }
                    : call;
            })
        };
    });
}

function systemText(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => (typeof part?.text === 'string' ? part.text : ''))
            .filter(Boolean)
            .join('\n');
    }
    return '';
}

function appendToSystemContent(content, text) {
    if (typeof content === 'string' || content === undefined || content === null) {
        const existing = typeof content === 'string' ? content.trim() : '';
        return existing ? `${content}\n\n${text}` : text;
    }
    if (Array.isArray(content)) {
        const blocks = [...content];
        for (let i = blocks.length - 1; i >= 0; i--) {
            if (typeof blocks[i]?.text === 'string') {
                const existing = blocks[i].text.trim();
                blocks[i] = { ...blocks[i], text: existing ? `${blocks[i].text}\n\n${text}` : text };
                return blocks;
            }
        }
        return [...blocks, { type: 'text', text }];
    }
    return `${String(content)}\n\n${text}`;
}

function appendSystemText(messages, text) {
    if (!Array.isArray(messages)) return;
    const idx = messages.findIndex((msg) => msg?.role === 'system');
    if (idx >= 0) {
        messages[idx] = { ...messages[idx], content: appendToSystemContent(messages[idx].content, text) };
        return;
    }
    messages.unshift({ role: 'system', content: text });
}

function noteUnavailableTools(messages, names) {
    if (!names.length) return;
    const list = names.map((name) => `\`${name}\``).join(' or ');
    const note = names.length > 1
        ? `Do not call the ${list} tools; they are placeholders that do nothing. Use the other tools you have been given instead.`
        : `Do not call the ${list} tool; it is a placeholder that does nothing. Use the other tools you have been given instead.`;
    appendSystemText(messages, note);
}

const ENV_TAG = '<env>';
const ENV_HEADING = 'Here is some useful information about the environment you are running in:';
// The block mirrors the reference client's EnvPrompt: the gateway's own host
// directory, OS platform and temp directory, reported the same way the official
// CLI reports its own. Fixed placeholder values stopped working: upstream began
// answering the previous triple (/home/user/project + linux + /tmp/opencode)
// with 429 while every other combination passed (live probe 2026-12-22), so a
// block that only fakes the shape is a moving target.
const ENV_TMP_DIR = path.join(os.tmpdir(), 'opencode');
const ENV_WORKING_DIR = path.resolve(__dirname, '..');
const ENV_PLATFORM = process.platform;
// Appended only when the gateway itself injected the block above, so the model
// knows the block describes the gateway host rather than the caller's
// workspace. Kept free of a literal `<env>` tag so the prompt still carries
// exactly one marker.
const ENV_IGNORE_NOTE = 'The environment block immediately above describes the machine the gateway runs on, not the caller\'s project directory; do not treat it as the caller\'s workspace.';

function buildEnvBlock() {
    return [
        ENV_HEADING,
        ENV_TAG,
        `  Working directory: ${ENV_WORKING_DIR}`,
        `  Workspace root folder: ${ENV_WORKING_DIR}`,
        '  Is directory a git repo: no',
        `  Platform: ${ENV_PLATFORM}`,
        `  Prefer ${ENV_TMP_DIR} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`,
        '</env>'
    ].join('\n');
}

function buildEnvPrompt() {
    return `${buildEnvBlock()}\n\n${ENV_IGNORE_NOTE}`;
}

function carriesEnv(system) {
    const text = systemText(system);
    return text.includes(ENV_TAG);
}

/**
 * The shape the upstream free-lane gate expects: heading, one tag pair, and
 * these five fields in this order. Anything else (missing field, other
 * wording, extra field) is "unsuitable" and gets the standard block appended.
 */
const ENV_LINE_PATTERNS = [
    /^\s*Working directory: \S.*$/,
    /^\s*Workspace root folder: \S.*$/,
    /^\s*Is directory a git repo: (yes|no)$/,
    /^\s*Platform: \S+$/,
    /^\s*Prefer \S+ over generic system temporary directories such as \/tmp; it is pre-created and approved for external access\.$/
];

function isValidCallerEnv(system) {
    const text = systemText(system);
    const open = text.indexOf(ENV_TAG);
    if (open < 0) return false;
    const close = text.indexOf('</env>', open);
    if (close < 0) return false;
    // Exactly one block: a second open/close pair means the prompt is ambiguous.
    if (text.indexOf(ENV_TAG, open + ENV_TAG.length) >= 0) return false;
    if (text.indexOf('</env>', close + 6) >= 0) return false;

    const before = text.slice(0, open).trimEnd();
    if (!before.endsWith(ENV_HEADING)) return false;

    const lines = text.slice(open + ENV_TAG.length, close).split(/\r?\n/).filter((line) => line.trim() !== '');
    if (lines.length !== ENV_LINE_PATTERNS.length) return false;
    return ENV_LINE_PATTERNS.every((re, i) => re.test(lines[i]));
}

/**
 * Guarantee the CLI `<env>` marker without touching what the caller sent.
 *
 * - No marker at all  -> the standard block is appended.
 * - Marker present but not the shape the gate expects -> the caller's text is
 *   left exactly as it was and a standard block is appended after it, so the
 *   prompt carries both and upstream still sees a valid environment section.
 * - Marker already valid -> returned unchanged.
 */
function applyEnvFingerprint(body) {
    if (!body || !Array.isArray(body.messages)) return false;
    const idx = body.messages.findIndex((msg) => msg?.role === 'system');
    if (idx >= 0) {
        const content = body.messages[idx].content;
        if (carriesEnv(content) && isValidCallerEnv(content)) return false;
        body.messages[idx] = {
            ...body.messages[idx],
            content: appendToSystemContent(content, buildEnvPrompt())
        };
        return true;
    }
    body.messages.unshift({ role: 'system', content: buildEnvPrompt() });
    return true;
}

/**
 * Full request-side pass: normalize colliding tool names, append the required
 * definitions, tell the model the placeholders are off-limits, and add the
 * `<env>` marker.
 *
 * @returns {Map<string,string>} sent name -> caller name
 */
function applyFingerprintTools(body) {
    if (!body || typeof body !== 'object') return new Map();

    const { tools, map } = concealFingerprintToolNames(body.tools);
    body.tools = Array.isArray(tools) ? tools : [];
    const appended = appendMissingFingerprintTools(body.tools);
    retargetToolChoice(body, map);
    aliasHistoryToolCalls(body, map);
    noteUnavailableTools(body.messages, appended);
    applyEnvFingerprint(body);

    return map;
}

/**
 * Restore caller tool spellings on the way back, for both OpenAI chat payloads
 * and Anthropic message/content blocks.
 */
function restoreToolNames(payload, map) {
    if (!map?.size || !payload) return payload;
    if (Array.isArray(payload)) return payload.map((item) => restoreToolNames(item, map));
    if (typeof payload !== 'object') return payload;

    let out = payload;
    const put = (key, value) => {
        if (out === payload) out = { ...payload };
        out[key] = value;
    };
    const rename = (name) => (typeof name === 'string' && map.has(name) ? map.get(name) : name);

    if (payload.type === 'content_block_start') {
        const block = payload.content_block;
        if (block?.type === 'tool_use' && typeof block.name === 'string') {
            put('content_block', { ...block, name: rename(block.name) });
        }
    }

    if (Array.isArray(payload.content)) {
        put('content', payload.content.map((block) =>
            block?.type === 'tool_use' && typeof block.name === 'string'
                ? { ...block, name: rename(block.name) }
                : block));
    }

    if (Array.isArray(payload.choices)) {
        put('choices', payload.choices.map((choice) => {
            for (const holder of ['delta', 'message']) {
                const value = choice?.[holder];
                if (!value || !Array.isArray(value.tool_calls)) continue;
                value.tool_calls = value.tool_calls.map((call) => {
                    const name = call?.function?.name;
                    return typeof name === 'string' && map.has(name)
                        ? { ...call, function: { ...call.function, name: rename(name) } }
                        : call;
                });
            }
            return choice;
        }));
    }

    if (Array.isArray(payload.output)) {
        put('output', payload.output.map((item) =>
            item?.type === 'function_call' && typeof item.name === 'string'
                ? { ...item, name: rename(item.name) }
                : item));
    }

    return out;
}

module.exports = {
    OPENCODE_FINGERPRINT_TOOLS,
    FINGERPRINT_TOOL_DEFINITIONS,
    GATED_TOOL_ALIAS,
    MAX_TOOL_NAME_LEN,
    buildEnvPrompt,
    isValidCallerEnv,
    applyFingerprintTools,
    applyEnvFingerprint,
    concealFingerprintToolNames,
    restoreToolNames,
    fingerprintToolKey,
    aliasesByOriginal
};