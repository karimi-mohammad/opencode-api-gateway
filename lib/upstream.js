'use strict';

const http = require('http');
const https = require('https');
const net = require('net');
const crypto = require('crypto');
const { URL } = require('url');

const {
    OPENCODE_UA,
    OPENCODE_CLIENT,
    BUN_CIPHERS,
    UPSTREAM_BASE,
    CHAT_PATH,
    MODELS_PATH,
    PROXY_URL,
    UPSTREAM_TIMEOUT_MS,
    TUNNEL_TIMEOUT_MS,
    OVERLOAD_ATTEMPTS,
    OVERLOAD_BASE_MS,
    OVERLOAD_MAX_MS,
    SESSION_TTL_MS
} = require('./config');

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SESSION_RE = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/;
const SESSION_MASK = (1n << 48n) - 1n;

function randomBase62(length) {
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) out += BASE62[bytes[i] % 62];
    return out;
}

// Upstream decodes the 12-hex prefix as ~(timeMs * 0x1000 + counter) and rejects
// sessions whose time is in the future or outside the free-tier window, so this
// must mirror the CLI's encoder rather than hash anything.
let lastTimestamp = 0;
let counter = 0;

function descendingTimeHex(time, counterValue) {
    return (~(BigInt(time) * 0x1000n + BigInt(counterValue)) & SESSION_MASK)
        .toString(16)
        .padStart(12, '0');
}

function generateSessionId(timestamp = Date.now()) {
    if (timestamp !== lastTimestamp) {
        lastTimestamp = timestamp;
        counter = 0;
    }
    counter++;
    return `ses_${descendingTimeHex(timestamp, counter)}${randomBase62(14)}`;
}

// One stable canonical session per proxy process: the free lane accounts quota
// per session, and minting a new id per request burns it immediately.
let stableSession = null;
let stableSessionAt = 0;

function getSession() {
    if (stableSession && Date.now() - stableSessionAt < SESSION_TTL_MS) return stableSession;
    stableSession = generateSessionId();
    stableSessionAt = Date.now();
    return stableSession;
}

function forgetSession() {
    stableSession = null;
    stableSessionAt = 0;
}

function normalizeIncomingSession(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return SESSION_RE.test(trimmed) ? trimmed : null;
}

function sleep(ms, signal) {
    return new Promise((resolve) => {
        if (signal?.aborted) return resolve();
        const onAbort = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
            signal?.removeEventListener?.('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener?.('abort', onAbort, { once: true });
    });
}

function proxyAuthHeader(parsed) {
    if (!parsed.username && !parsed.password) return null;
    const user = decodeURIComponent(parsed.username || '');
    const pass = decodeURIComponent(parsed.password || '');
    return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

/**
 * Open an HTTP CONNECT tunnel. Buffers the reply until the header terminator is
 * seen, so a proxy that splits its response across packets does not hang us, and
 * rejects non-200 replies instead of speaking TLS into a proxy error page.
 */
function openTunnel(proxyUrl, targetHost, targetPort = 443) {
    return new Promise((resolve, reject) => {
        let parsed;
        try {
            parsed = new URL(proxyUrl);
        } catch {
            return reject(new Error(`Invalid PROXY_URL: ${proxyUrl}`));
        }
        if (parsed.protocol !== 'http:') {
            return reject(new Error(`Unsupported proxy scheme ${parsed.protocol}; use http://host:port`));
        }

        const port = Number(parsed.port || 80);
        const socket = net.connect(port, parsed.hostname);
        let buffer = '';
        let settled = false;

        const fail = (error) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            reject(error);
        };

        socket.setTimeout(TUNNEL_TIMEOUT_MS, () => fail(Object.assign(
            new Error(`Proxy CONNECT timed out after ${TUNNEL_TIMEOUT_MS}ms`),
            { code: 'ETUNNELTIMEOUT' }
        )));
        socket.on('error', fail);
        socket.on('connect', () => {
            const lines = [`CONNECT ${targetHost}:${targetPort} HTTP/1.1`, `Host: ${targetHost}:${targetPort}`];
            const auth = proxyAuthHeader(parsed);
            if (auth) lines.push(`Proxy-Authorization: ${auth}`);
            socket.write(`${lines.join('\r\n')}\r\n\r\n`);
        });
        socket.on('data', (chunk) => {
            buffer += chunk.toString('latin1');
            if (!buffer.includes('\r\n\r\n')) return;
            if (settled) return;
            settled = true;
            socket.setTimeout(0);
            const statusLine = buffer.split('\r\n', 1)[0];
            const match = statusLine.match(/^HTTP\/1\.[01]\s+(\d{3})/);
            if (!match || Number(match[1]) !== 200) {
                socket.destroy();
                return reject(Object.assign(
                    new Error(`Proxy CONNECT refused: ${statusLine}`),
                    { code: 'EPROXYCONNECT', statusCode: match ? Number(match[1]) : 0 }
                ));
            }
            resolve(socket);
        });
    });
}

/**
 * Single upstream request. Returns the live IncomingMessage so streamed bodies
 * are never buffered here.
 */
async function requestUpstream({ method = 'POST', path, headers, body, proxyUrl = PROXY_URL }) {
    const target = new URL(path, UPSTREAM_BASE);
    const socket = proxyUrl ? await openTunnel(proxyUrl, target.hostname, Number(target.port || 443)) : null;

    return new Promise((resolve, reject) => {
        const request = https.request({
            host: target.hostname,
            port: Number(target.port || 443),
            path: `${target.pathname}${target.search}`,
            method,
            headers,
            agent: false,
            ...(socket ? { socket } : {}),
            // The free-tier gate hashes the ClientHello cipher list; without this
            // Node's OpenSSL default list is refused with 429 FreeUsageLimitError.
            ciphers: BUN_CIPHERS,
            minVersion: 'TLSv1.2',
            ALPNProtocols: ['http/1.1'],
            // Never inherit NODE_TLS_REJECT_UNAUTHORIZED=0 from the parent env.
            rejectUnauthorized: true
        }, (res) => resolve(res));

        request.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
            request.destroy(Object.assign(new Error(`Upstream timed out after ${UPSTREAM_TIMEOUT_MS}ms`), {
                code: 'EUPSTREAMTIMEOUT'
            }));
        });
        request.on('error', (error) => {
            socket?.destroy();
            reject(error);
        });
        if (body !== undefined && body !== null) request.write(body);
        request.end();
    });
}

function readAll(res, maxBytes = 256 * 1024) {
    return new Promise((resolve) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
            if (size >= maxBytes) return;
            chunks.push(chunk);
            size += chunk.length;
            if (size >= maxBytes) res.destroy();
        });
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        res.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
        res.on('error', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
}

function buildHeaders(bodyLength) {
    const session = getSession();
    return {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer public',
        'User-Agent': OPENCODE_UA,
        'x-opencode-client': OPENCODE_CLIENT,
        'x-opencode-session': session,
        'x-opencode-session-id': session,
        'x-session-affinity': session,
        'x-session-id': session,
        'x-opencode-project': 'global',
        'Accept': 'text/event-stream',
        'Content-Length': bodyLength
    };
}

/**
 * Send a request with the free-lane load-shedding retry. Overloaded 429s are
 * retried with backoff; a spent/flagged session is dropped so the next request
 * mints a fresh one.
 *
 * @returns {{ok: boolean, res?: import('http').IncomingMessage, statusCode: number, headers?: object, text?: string, error?: string}}
 */
async function callUpstream({ body, signal, path = CHAT_PATH, method = 'POST', accept = 'text/event-stream', on429 = null }) {
    const headers = buildHeaders(Buffer.byteLength(body));
    headers.Accept = accept;

    for (let attempt = 1; ; attempt++) {
        let res;
        try {
            res = await requestUpstream({ method, path, headers, body });
        } catch (error) {
            return { ok: false, statusCode: 0, error: error.message, code: error.code, requestHeaders: headers };
        }

        if (res.statusCode < 400) return { ok: true, res, statusCode: res.statusCode, headers: res.headers, requestHeaders: headers };

        const text = await readAll(res);
        const overloaded = res.statusCode === 429 && /overloaded/i.test(text);

        // Every observed 429 is a signal that this egress may need rotating.
        // The listener applies its own cooldown, so retries cannot storm it.
        if (res.statusCode === 429 && typeof on429 === 'function') {
            try { on429({ statusCode: res.statusCode, overloaded, attempt }); } catch { /* listener must not raise */ }
        }

        if (overloaded && attempt < OVERLOAD_ATTEMPTS && !signal?.aborted) {
            const backoff = Math.min(OVERLOAD_BASE_MS * attempt, OVERLOAD_MAX_MS);
            await sleep(backoff + Math.random() * 250, signal);
            continue;
        }

        if (res.statusCode === 403 || res.statusCode === 429) forgetSession();
        return { ok: false, statusCode: res.statusCode, headers: res.headers, text, requestHeaders: headers };
    }
}

let modelsCache = { at: 0, models: null, error: null, latencyMs: 0 };
const MODELS_TTL_MS = 10 * 60 * 1000;

async function fetchModels({ force = false } = {}) {
    const fresh = modelsCache.models && Date.now() - modelsCache.at < MODELS_TTL_MS;
    if (fresh && !force) return { ...modelsCache, cached: true };

    const started = Date.now();
    try {
        const res = await requestUpstream({
            method: 'GET',
            path: MODELS_PATH,
            headers: {
                'Accept': 'application/json',
                'Authorization': 'Bearer public',
                'User-Agent': OPENCODE_UA,
                'x-opencode-client': OPENCODE_CLIENT
            }
        });
        const text = await readAll(res, 4 * 1024 * 1024);
        modelsCache = {
            at: Date.now(),
            models: JSON.parse(text).data || [],
            error: res.statusCode === 200 ? null : `HTTP ${res.statusCode}`,
            latencyMs: Date.now() - started
        };
    } catch (error) {
        modelsCache = {
            at: Date.now(),
            models: modelsCache.models,
            error: error.message,
            latencyMs: Date.now() - started
        };
    }
    return { ...modelsCache, cached: false };
}

/** Catalogue already in memory; never blocks a chat request on a fetch. */
function cachedModels() {
    return modelsCache.models || [];
}

/** Refresh the catalogue in the background (used at startup). */
function warmModels() {
    fetchModels().catch(() => {});
}

module.exports = {
    cachedModels,
    warmModels,
    generateSessionId,
    getSession,
    forgetSession,
    normalizeIncomingSession,
    openTunnel,
    requestUpstream,
    readAll,
    callUpstream,
    buildHeaders,
    fetchModels,
    SESSION_RE,
    descendingTimeHex,
    randomBase62
};