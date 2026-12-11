'use strict';

const http = require('http');
const https = require('https');
const { URL } = require('url');

// A 429 from the upstream means this lane/egress is being throttled. The
// operator may run their own egress proxy with an endpoint that rotates the
// exit node when called. We call it with a plain GET, fire-and-forget, and at
// most once per cooldown window so a burst of 429s cannot hammer it.
//
// The cooldown gates this hook and nothing else: it never holds, queues or
// delays a proxied request. The gateway keeps forwarding traffic (and retrying
// overloaded 429s) throughout the window; only the rotation GET is skipped.

const HOOK_TIMEOUT_MS = 5000;
const MAX_ENTRIES = 64;

// key (url) -> { lastAt, lastStatus, lastError, failures }
// lastAt is the moment the hook was claimed, so a failing hook waits out the
// same cooldown as a successful one instead of being retried on every 429.
const state = new Map();

function hookKey(url) {
    return String(url || '');
}

function getStatus(url) {
    const entry = state.get(hookKey(url));
    if (!entry) return { lastAt: null, lastStatus: null, lastError: null, failures: 0 };
    return { ...entry };
}

function cooldownRemaining(url, cooldownSeconds, now = Date.now()) {
    const entry = state.get(hookKey(url));
    if (!entry || !entry.lastAt) return 0;
    const elapsed = now - entry.lastAt;
    const cooldownMs = Math.max(0, Number(cooldownSeconds) || 0) * 1000;
    return Math.max(0, cooldownMs - elapsed);
}

/**
 * Decide whether a 429 may trigger the hook now, and mark it as taken when it
 * may. The caller then runs the GET; marking here (synchronously) means two
 * concurrent 429s cannot both pass the cooldown check.
 */
function claim(url, cooldownSeconds, now = Date.now()) {
    if (!url) return { allowed: false, reason: 'no-hook' };
    const remaining = cooldownRemaining(url, cooldownSeconds, now);
    if (remaining > 0) return { allowed: false, reason: 'cooldown', remainingMs: remaining };
    const key = hookKey(url);
    const previous = state.get(key) || { lastStatus: null, lastError: null, failures: 0 };
    state.set(key, { ...previous, lastAt: now });
    if (state.size > MAX_ENTRIES) {
        const oldest = state.keys().next().value;
        if (oldest !== key) state.delete(oldest);
    }
    return { allowed: true };
}

function fetchHook(url, timeoutMs = HOOK_TIMEOUT_MS) {
    return new Promise((resolve) => {
        let parsed;
        try {
            parsed = new URL(url);
        } catch {
            resolve({ ok: false, statusCode: 0, error: `Invalid hook URL: ${url}` });
            return;
        }

        const client = parsed.protocol === 'https:' ? https : http;
        let settled = false;
        const done = (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };

        let request;
        try {
            request = client.request({
                protocol: parsed.protocol,
                hostname: parsed.hostname,
                port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
                path: `${parsed.pathname}${parsed.search}`,
                method: 'GET',
                headers: { 'User-Agent': 'opencode-proxy-rotation/1' },
                agent: false,
                // The hook is an operator endpoint; honor its TLS as-is.
                rejectUnauthorized: true
            }, (res) => {
                res.resume();
                done({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode });
            });
        } catch (error) {
            done({ ok: false, statusCode: 0, error: error.message });
            return;
        }

        request.setTimeout(timeoutMs, () => {
            request.destroy(Object.assign(new Error(`Hook timed out after ${timeoutMs}ms`), { code: 'EHOOKTIMEOUT' }));
        });
        request.on('error', (error) => done({ ok: false, statusCode: 0, error: error.message }));
        request.end();
    });
}

/**
 * Claim and fire the rotation GET. Never throws and never blocks the caller:
 * the returned promise resolves with the outcome, and callers that do not
 * await it are fine.
 *
 * @returns {Promise<{called: boolean, reason?: string, statusCode?: number, error?: string, remainingMs?: number}>}
 */
function trigger(url, cooldownSeconds) {
    const decision = claim(url, cooldownSeconds);
    if (!decision.allowed) return Promise.resolve({ called: false, ...decision });

    const key = hookKey(url);
    return fetchHook(url).then((result) => {
        const entry = state.get(key) || {};
        state.set(key, {
            ...entry,
            lastStatus: result.statusCode ?? null,
            lastError: result.error || null,
            failures: result.ok ? 0 : (entry.failures || 0) + 1
        });
        return { called: true, ...result };
    }).catch((error) => {
        const entry = state.get(key) || {};
        state.set(key, { ...entry, lastStatus: null, lastError: error.message, failures: (entry.failures || 0) + 1 });
        return { called: true, ok: false, statusCode: 0, error: error.message };
    });
}

/** Test seam: forget all cooldown state. */
function reset() {
    state.clear();
}

module.exports = {
    trigger,
    claim,
    cooldownRemaining,
    getStatus,
    reset,
    HOOK_TIMEOUT_MS
};
