'use strict';

// Persistent token-usage ledger: one bucket per hour + API key + model, so the
// dashboard can chart consumed tokens over any range without keeping each
// request forever.
//
// Cache-hit tokens come from the upstream OpenAI-compatible `usage` object:
//   - input_tokens      = prompt_tokens - cached input tokens
//   - cacheReadTokens   = prompt_tokens_details.cached_tokens (or
//                         prompt_cache_hit_tokens / cache_read_input_tokens)
//   - cacheWriteTokens  = cache_creation_input_tokens / cache_write_tokens
//   - outputTokens      = completion_tokens
//   - cacheReadOutputTokens = completion_tokens_details.cached_tokens when the
//                         upstream reports cached output tokens (usually 0)
// Anthropic-shaped clients see input_tokens (fresh) and the cache_* totals.

const fs = require('fs');
const path = require('path');

const { DATA_DIR } = require('./config');

const USAGE_FILE = path.join(DATA_DIR, 'usage.json');
const BUCKET_MS = 60 * 60 * 1000; // hourly buckets
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000; // prune older than ~6 months
const MAX_BUCKETS = 20000;
const PERSIST_DELAY_MS = 500;

const EMPTY_USAGE = () => ({
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheReadOutputTokens: 0
});

let state = null;
let dirty = false;
let persistTimer = null;

function load() {
    if (state) return state;
    try {
        const parsed = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
        state = parsed && typeof parsed === 'object' && Array.isArray(parsed.buckets)
            ? { version: 1, buckets: parsed.buckets }
            : { version: 1, buckets: [] };
    } catch {
        state = { version: 1, buckets: [] };
    }
    return state;
}

function writeState() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${USAGE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(load(), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, USAGE_FILE);
}

function flush() {
    if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    if (!dirty) return;
    dirty = false;
    try {
        writeState();
    } catch {
        dirty = true;
    }
}

/** Persist soon (coalesced), so a burst of requests writes the file once. */
function schedulePersist() {
    dirty = true;
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
        persistTimer = null;
        flush();
    }, PERSIST_DELAY_MS);
    if (typeof persistTimer.unref === 'function') persistTimer.unref();
}

function persistImmediately() {
    if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    dirty = false;
    try {
        writeState();
    } catch {
        dirty = true;
    }
}

function toNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

/**
 * Normalise an upstream (OpenAI-compatible) usage object into our token
 * ledger shape. Unknown fields fall back to 0; cache totals are clamped to the
 * reported prompt size so a noisy upstream cannot make fresh input negative.
 */
function normalizeUsage(raw) {
    if (!raw || typeof raw !== 'object') return EMPTY_USAGE();
    const prompt = toNumber(raw.prompt_tokens ?? raw.input_tokens);
    const completion = toNumber(raw.completion_tokens ?? raw.output_tokens);
    const details = raw.prompt_tokens_details || raw.input_tokens_details || {};
    const outputDetails = raw.completion_tokens_details || raw.output_tokens_details || {};
    const cacheRead = toNumber(
        details.cached_tokens
        ?? raw.cached_tokens
        ?? raw.prompt_cache_hit_tokens
        ?? raw.cache_read_input_tokens
        ?? raw.cache_read_tokens
    );
    const cacheWrite = toNumber(
        raw.cache_creation_input_tokens
        ?? raw.cache_write_tokens
        ?? details.cache_creation_tokens
    );
    const cacheReadOutput = toNumber(
        outputDetails.cached_tokens
        ?? raw.cached_output_tokens
        ?? raw.cache_read_output_tokens
    );

    const boundedRead = Math.min(prompt, cacheRead);
    const boundedWrite = Math.min(Math.max(0, prompt - boundedRead), cacheWrite);
    const fresh = Math.max(0, prompt - boundedRead - boundedWrite);
    return {
        inputTokens: fresh,
        outputTokens: completion,
        cacheReadTokens: boundedRead,
        cacheWriteTokens: boundedWrite,
        cacheReadOutputTokens: cacheReadOutput
    };
}

function bucketStart(ms) {
    return Math.floor(ms / BUCKET_MS) * BUCKET_MS;
}

function prune(now) {
    const current = load();
    const cutoff = now - MAX_AGE_MS;
    if (current.buckets.length <= MAX_BUCKETS && current.buckets.every((b) => b.start >= cutoff)) {
        return;
    }
    current.buckets = current.buckets
        .filter((bucket) => bucket.start >= cutoff)
        .slice(-MAX_BUCKETS);
}

/**
 * Record one completed request's tokens against a key (by stable id) and the
 * resolved upstream model. `usage` may be either our normalised shape or a raw
 * OpenAI-style usage object; `normalizeUsage` handles the latter.
 */
function record({ keyId = null, model = null, usage = null, at = Date.now() } = {}) {
    const current = load();
    const start = bucketStart(at);
    const normalized = usage && 'cacheReadTokens' in usage
        ? { ...EMPTY_USAGE(), ...usage }
        : normalizeUsage(usage);
    const key = keyId || null;
    const entry = current.buckets.find((bucket) =>
        bucket.start === start
        && (bucket.keyId || null) === key
        && (bucket.model || null) === (model || null)
    );
    const target = entry || {
        start,
        keyId: key,
        model: model || null,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        cacheReadOutputTokens: 0
    };
    target.requests += 1;
    target.inputTokens += normalized.inputTokens || 0;
    target.outputTokens += normalized.outputTokens || 0;
    target.cacheReadTokens += normalized.cacheReadTokens || 0;
    target.cacheWriteTokens += normalized.cacheWriteTokens || 0;
    target.cacheReadOutputTokens += normalized.cacheReadOutputTokens || 0;
    if (!entry) current.buckets.push(target);
    prune(at);
    schedulePersist();
    return target;
}

const RANGE_ALIASES = {
    hour: 1 * 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '12h': 12 * 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
    '3d': 3 * 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
    '2w': 14 * 24 * 60 * 60 * 1000,
    month: 30 * 24 * 60 * 60 * 1000,
    year: 365 * 24 * 60 * 60 * 1000,
    all: Infinity
};

const DAY_MS = 24 * 60 * 60 * 1000;

function groupSeriesStart(start, granularity) {
    if (granularity === 'day') return Math.floor(start / DAY_MS) * DAY_MS;
    if (granularity === 'month') {
        const date = new Date(start);
        return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    }
    return start;
}

function addTotals(target, bucket) {
    target.requests += bucket.requests || 0;
    target.inputTokens += bucket.inputTokens || 0;
    target.outputTokens += bucket.outputTokens || 0;
    target.cacheReadTokens += bucket.cacheReadTokens || 0;
    target.cacheWriteTokens += bucket.cacheWriteTokens || 0;
    target.cacheReadOutputTokens += bucket.cacheReadOutputTokens || 0;
}

/**
 * Summarise usage between `from` and `to` (epoch ms), optionally filtered to
 * one key (id, or null/undefined for all) and/or one model. `granularity`
 * groups the chart series into hourly (`hour`), daily (`day`) or monthly
 * (`month`) points.
 */
function summary({
    from = 0,
    to = Date.now(),
    keyId = undefined,
    model = undefined,
    granularity = 'hour'
} = {}) {
    const current = load();
    const endAt = Number.isFinite(to) ? to : Date.now();
    const startAt = Number.isFinite(from) ? from : 0;
    const rangeStart = bucketStart(startAt);
    const buckets = current.buckets.filter((bucket) => {
        if (bucket.start < rangeStart) return false;
        if (bucket.start > endAt) return false;
        if (keyId !== undefined && keyId !== null && bucket.keyId !== keyId) return false;
        if (model !== undefined && model !== null && bucket.model !== model) return false;
        return true;
    });

    const totals = {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        cacheReadOutputTokens: 0,
        totalTokens: 0
    };
    const byModel = new Map();
    const byKey = new Map();
    const series = new Map();

    for (const bucket of buckets) {
        addTotals(totals, bucket);

        const modelKey = bucket.model || 'unknown';
        const modelRow = byModel.get(modelKey) || { model: modelKey, requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheReadOutputTokens: 0 };
        addTotals(modelRow, bucket);
        byModel.set(modelKey, modelRow);

        const keyKey = bucket.keyId || '__none__';
        const keyRow = byKey.get(keyKey) || { keyId: bucket.keyId || null, requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheReadOutputTokens: 0 };
        addTotals(keyRow, bucket);
        byKey.set(keyKey, keyRow);

        const seriesStart = groupSeriesStart(bucket.start, granularity);
        const point = series.get(seriesStart) || { start: seriesStart, requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheReadOutputTokens: 0 };
        addTotals(point, bucket);
        series.set(seriesStart, point);
    }

    function finalize(row) {
        const prompt = row.inputTokens + row.cacheReadTokens + row.cacheWriteTokens;
        const output = row.outputTokens + row.cacheReadOutputTokens;
        return {
            ...row,
            promptTokens: prompt,
            outputTokensTotal: output,
            totalTokens: prompt + output,
            cacheHitRate: prompt > 0 ? Math.round((row.cacheReadTokens / prompt) * 10000) / 100 : 0
        };
    }

    const finalByModel = [...byModel.values()].map(finalize);
    const finalByKey = [...byKey.values()].map(finalize);
    return {
        from: startAt,
        to: endAt,
        granularity,
        totals: finalize(totals),
        byModel: finalByModel.sort((a, b) => b.totalTokens - a.totalTokens),
        byKey: finalByKey.sort((a, b) => b.totalTokens - a.totalTokens),
        series: [...series.values()].sort((a, b) => a.start - b.start)
    };
}

function parseRange(value, now = Date.now()) {
    const text = String(value ?? 'day').trim().toLowerCase();
    if (RANGE_ALIASES[text] !== undefined) {
        return RANGE_ALIASES[text] === Infinity ? 0 : now - RANGE_ALIASES[text];
    }
    const explicit = Number(text);
    if (Number.isFinite(explicit) && explicit >= 0) return explicit;
    return now - RANGE_ALIASES.day;
}

function defaultGranularity(value) {
    const text = String(value ?? 'day').trim().toLowerCase();
    if (text === 'hour' || text === '6h' || text === '12h' || text === 'day') return 'hour';
    if (text === '3d' || text === 'week' || text === '2w' || text === 'month') return 'day';
    if (text === 'year' || text === 'all') return 'month';
    return 'day';
}

function reset() {
    state = { version: 1, buckets: [] };
    persistImmediately();
}

// Make sure a scheduled write is not lost when the process exits cleanly.
process.on('exit', () => {
    if (dirty) flush();
});

module.exports = {
    normalizeUsage,
    record,
    summary,
    parseRange,
    defaultGranularity,
    flush,
    reset,
    USAGE_FILE,
    BUCKET_MS,
    RANGE_ALIASES
};
