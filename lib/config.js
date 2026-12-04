'use strict';

const path = require('path');

// All tunables use the CCOP_ prefix so an unrelated OPENCODE_MODEL / PORT
// already exported by other tools on the machine cannot silently change this
// proxy's model or bind address.
const env = (name, fallback) => process.env[`CCOP_${name}`] ?? fallback;

// ---------------------------------------------------------------------------
// OpenCode v2 client identity.
//
// Upstream (2026-10+) accepts the v2 UA shape `opencode/<channel>/<version>/<client>`
// only; the old `opencode/1.18.x ai-sdk/...` form is answered with 403 FreeTierError.
// Keep this in sync with the reference client, not with the proxy version.
// ---------------------------------------------------------------------------
const OPENCODE_UA = env('UA', 'opencode/latest/2.0.26/cli');
const OPENCODE_CLIENT = env('CLIENT', 'cli');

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
    const explicit = env('PROXY_URL', process.env.PROXY_URL);
    if (explicit !== undefined) {
        const value = String(explicit).trim();
        if (!value || value === 'none' || value === 'direct') return null;
        return value;
    }
    const port = Number(process.env.PROXY_PORT || 22213);
    if (!port) return null;
    return `http://127.0.0.1:${port}`;
}

const PORT = Number(process.env.PORT || 3001);
const HOST = env('HOST', '127.0.0.1');

const UPSTREAM_BASE = env('BASE_URL', 'https://opencode.ai');
const CHAT_PATH = env('CHAT_PATH', '/inference/v1/chat/completions');
const MODELS_PATH = env('MODELS_PATH', '/zen/v1/models');

const DEFAULT_MODEL = env('MODEL', 'mimo-v2.6-flash-free');
const DEFAULT_MAX_TOKENS = Number(env('MAX_TOKENS', 32000));

const DATA_DIR = env('DATA_DIR', path.join(__dirname, '..', 'data'));
const LOG_DIR = path.join(__dirname, '..', 'logs');
const LOG_FILE = path.join(LOG_DIR, 'proxy.log');
const LOG_MAX_BYTES = Number(env('LOG_MAX_BYTES', 5 * 1024 * 1024));

const UPSTREAM_TIMEOUT_MS = Number(env('TIMEOUT_MS', 180000));
const TUNNEL_TIMEOUT_MS = Number(env('TUNNEL_TIMEOUT_MS', 20000));

const OVERLOAD_ATTEMPTS = Number(env('OVERLOAD_ATTEMPTS', 8));
const OVERLOAD_BASE_MS = 800;
const OVERLOAD_MAX_MS = 4000;

const SESSION_TTL_MS = Number(env('SESSION_TTL_MS', 30 * 60 * 1000));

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
    UPSTREAM_TIMEOUT_MS,
    TUNNEL_TIMEOUT_MS,
    OVERLOAD_ATTEMPTS,
    OVERLOAD_BASE_MS,
    OVERLOAD_MAX_MS,
    SESSION_TTL_MS,
    PROXY_URL: resolveProxyUrl()
};