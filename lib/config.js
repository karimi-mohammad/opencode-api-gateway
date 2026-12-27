'use strict';

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// .env loading
//
// Node does not read .env on its own before v20.12, and the proxy supports
// 18.17+, so the file is parsed here. Real environment variables always win:
// a value already set in the process is never overwritten.
// ---------------------------------------------------------------------------
function loadEnvFile(file) {
    let text;
    try {
        text = fs.readFileSync(file, 'utf8');
    } catch {
        return;
    }

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;

        const eq = line.indexOf('=');
        if (eq < 1) continue;

        const key = line.slice(0, eq).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
        if (Object.prototype.hasOwnProperty.call(process.env, key)) continue;

        let value = line.slice(eq + 1).trim();
        const quoted = value.length >= 2
            && (value[0] === '"' || value[0] === "'")
            && value[value.length - 1] === value[0];

        if (quoted) {
            value = value.slice(1, -1);
        } else {
            const comment = value.indexOf(' #');
            if (comment !== -1) value = value.slice(0, comment).trim();
        }

        process.env[key] = value;
    }
}

loadEnvFile(process.env.CCOP_ENV_FILE || path.join(__dirname, '..', '.env'));

// All tunables use the CCOP_ prefix so an unrelated OPENCODE_MODEL already
// exported by other tools on the machine cannot silently change this proxy's
// model. PORT and PROXY_PORT stay bare for convenience (see README).
function readString(name, fallback) {
    const raw = process.env[`CCOP_${name}`];
    if (raw === undefined) return fallback;
    const value = String(raw).trim();
    return value === '' ? fallback : value;
}

// A typo in a numeric setting must fail at startup, not become NaN and disable
// the timeout it was meant to configure.
function readNumber(name, fallback, { min = -Infinity } = {}) {
    const raw = process.env[`CCOP_${name}`];
    if (raw === undefined || String(raw).trim() === '') return fallback;

    const value = Number(raw);
    if (!Number.isFinite(value) || value < min) {
        throw new Error(
            `CCOP_${name} must be a number >= ${min}, got ${JSON.stringify(raw)}`
        );
    }
    return value;
}

function readPort(name, fallback) {
    const raw = process.env[name];
    if (raw === undefined || String(raw).trim() === '') return fallback;

    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
        throw new Error(`${name} must be an integer between 1 and 65535, got ${JSON.stringify(raw)}`);
    }
    return value;
}

// ---------------------------------------------------------------------------
// OpenCode v2 client identity.
//
// Upstream (2026-10+) accepts the v2 UA shape `opencode/<channel>/<version>/<client>`
// only; the old `opencode/1.18.x ai-sdk/...` form is answered with 403 FreeTierError.
// Keep this in sync with the reference client, not with the proxy version.
// ---------------------------------------------------------------------------
const OPENCODE_UA = readString('UA', 'opencode/latest/2.0.26/cli');
const OPENCODE_CLIENT = readString('CLIENT', 'cli');

// BoringSSL/Bun cipher list. The free-tier gate hashes the TLS ClientHello cipher
// list; Node's OpenSSL default list is refused with 429 FreeUsageLimitError even
// when body/headers are byte-identical. This list is what the OpenCode CLI sends.
// Reordering is tolerated upstream, so keep the order stable anyway.
const BUN_CIPHERS = [
    'TLS_AES_128_GCM_SHA256',
    'TLS_AES_256_GCM_SHA384',
    'TLS_CHACHA20_POLY1305_SHA256',
    'ECDHE-ECDSA-AES128-GCM-SHA256',
    'ECDHE-RSA-AES128-GCM-SHA256',
    'ECDHE-ECDSA-AES256-GCM-SHA384',
    'ECDHE-RSA-AES256-GCM-SHA384',
    'ECDHE-ECDSA-CHACHA20-POLY1305',
    'ECDHE-RSA-CHACHA20-POLY1305',
    'ECDHE-ECDSA-AES128-SHA',
    'ECDHE-RSA-AES128-SHA',
    'ECDHE-ECDSA-AES256-SHA',
    'ECDHE-RSA-AES256-SHA',
    'AES128-GCM-SHA256',
    'AES256-GCM-SHA384',
    'AES128-SHA',
    'AES256-SHA'
].join(':');

function resolveProxyUrl() {
    const explicit = process.env.CCOP_PROXY_URL ?? process.env.PROXY_URL;
    if (explicit !== undefined) {
        const value = String(explicit).trim();
        if (!value || value === 'none' || value === 'direct') return null;
        return value;
    }
    const port = readPort('PROXY_PORT', 22211);
    return port ? `http://127.0.0.1:${port}` : null;
}

const PORT = readPort('PORT', 3001);
const HOST = readString('HOST', '127.0.0.1');

const UPSTREAM_BASE = readString('BASE_URL', 'https://opencode.ai');
const CHAT_PATH = readString('CHAT_PATH', '/inference/v1/chat/completions');
const MODELS_PATH = readString('MODELS_PATH', '/zen/v1/models');

const DEFAULT_MODEL = readString('MODEL', 'mimo-v2.6-flash-free');
const DEFAULT_MAX_TOKENS = readNumber('MAX_TOKENS', 32000, { min: 1 });

const DATA_DIR = readString('DATA_DIR', path.join(__dirname, '..', 'data'));
const LOG_DIR = readString('LOG_DIR', path.join(__dirname, '..', 'logs'));
const LOG_FILE = path.join(LOG_DIR, 'proxy.log');
const LOG_MAX_BYTES = readNumber('LOG_MAX_BYTES', 5 * 1024 * 1024, { min: 1 });

const MAX_BODY_BYTES = readNumber('MAX_BODY_BYTES', 32 * 1024 * 1024, { min: 1 });
const MAX_TRACE_BODY = readNumber('MAX_TRACE_BODY', 512 * 1024, { min: 0 });

const UPSTREAM_TIMEOUT_MS = readNumber('TIMEOUT_MS', 180000, { min: 1 });
const TUNNEL_TIMEOUT_MS = readNumber('TUNNEL_TIMEOUT_MS', 20000, { min: 1 });

const OVERLOAD_ATTEMPTS = readNumber('OVERLOAD_ATTEMPTS', 8, { min: 0 });
const OVERLOAD_BASE_MS = 800;
const OVERLOAD_MAX_MS = 4000;

const SESSION_TTL_MS = readNumber('SESSION_TTL_MS', 30 * 60 * 1000, { min: 0 });

// Desktop host integration. CCOP_SHUTDOWN_TOKEN enables POST /api/shutdown
// (the bundled desktop wrapper sets it and calls it when its window closes);
// unset means the endpoint does not exist. CCOP_CONSOLE_LOG=0 keeps the
// desktop host from echoing every log line to a console nobody sees.
const SHUTDOWN_TOKEN = readString('SHUTDOWN_TOKEN', '');
const CONSOLE_LOG_OVERRIDE = readString('CONSOLE_LOG', '');

module.exports = {
    OPENCODE_UA,
    OPENCODE_CLIENT,
    BUN_CIPHERS,
    PORT,
    HOST,
    UPSTREAM_BASE,
    CHAT_PATH,
    MODELS_PATH,
    DEFAULT_MODEL,
    DEFAULT_MAX_TOKENS,
    DATA_DIR,
    LOG_DIR,
    LOG_FILE,
    LOG_MAX_BYTES,
    MAX_BODY_BYTES,
    MAX_TRACE_BODY,
    UPSTREAM_TIMEOUT_MS,
    TUNNEL_TIMEOUT_MS,
    OVERLOAD_ATTEMPTS,
    OVERLOAD_BASE_MS,
    OVERLOAD_MAX_MS,
    SESSION_TTL_MS,
    SHUTDOWN_TOKEN,
    CONSOLE_LOG_OVERRIDE,
    PROXY_URL: resolveProxyUrl()
};
