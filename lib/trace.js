'use strict';

// In-memory ring buffer of the last N requests, surfaced by the dashboard.
// Nothing is persisted: restarting the proxy clears it.

const MAX_ENTRIES = 200;

let sequence = 0;
const entries = [];

function begin(entry = {}) {
    const item = {
        id: ++sequence,
        ts: new Date().toISOString(),
        pending: true,
        method: entry.method || 'POST',
        path: entry.path || '',
        kind: entry.kind || 'chat',
        requestedModel: entry.requestedModel || null,
        model: entry.model || null,
        streaming: Boolean(entry.streaming),
        requestPreview: entry.requestPreview || '',
        headers: entry.headers || null,
        query: entry.query || null,
        upstreamUrl: null,
        upstreamHeaders: null,
        upstreamPreview: '',
        toolCount: null,
        toolNames: null,
        toolChoice: null,
        bodyBytes: null,
        dumpFile: null,
        status: null,
        latencyMs: null,
        outputTokens: null,
        stopReason: null,
        responsePreview: '',
        error: null
    };

    entries.push(item);
    if (entries.length > MAX_ENTRIES) entries.shift();
    return item.id;
}

function finish(id, patch = {}) {
    const item = entries.find((entry) => entry.id === id);
    if (!item) return null;
    Object.assign(item, patch, { pending: false });
    return item;
}

function update(id, patch = {}) {
    const item = entries.find((entry) => entry.id === id);
    if (!item) return null;
    Object.assign(item, patch);
    return item;
}

function get(id) {
    return entries.find((entry) => entry.id === id) || null;
}

function list(after = 0, limit = 100) {
    return entries
        .filter((entry) => entry.id > after)
        .slice(-Math.max(1, Math.min(limit, MAX_ENTRIES)));
}

function clear() {
    entries.length = 0;
}

module.exports = { begin, finish, update, get, list, clear, MAX_ENTRIES };