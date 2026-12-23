'use strict';

// Persistent token-usage ledger.
//
// Recent requests are kept as individual timestamped events (7 days), so the
// dashboard can chart any granularity down to 1 minute (e.g. 15-minute slots
// for today). Older events are folded into hourly roll-up buckets which are
// kept for ~6 months. The dashboard's `summary()` accepts any range and any
// granularity from 1m up to month, zero-fills the main series across the
// range, and returns per-key / per-model timelines and key-model breakdowns.
//
// Cache-hit tokens come from the upstream OpenAI-compatible `usage` object:
//   - input_tokens      = prompt_tokens - cached input tokens
//   - cacheReadTokens   = prompt_tokens_details.cached_tokens (or
//                         prompt_cache_hit_tokens / cache_read_input_tokens)
//   - cacheWriteTokens  = cache_creation_input_tokens / cache_write_tokens
//   - outputTokens      = completion_tokens
//   - cacheReadOutputTokens = completion_tokens_details.cached_tokens when the
//                         upstream reports cached output tokens (usually 0)

const fs = require('fs');
const path = require('path');

const { DATA_DIR } = require('./config');

const USAGE_FILE = path.join(DATA_DIR, 'usage.json');
const MINUTE_MS = 60 * 1000;
const BUCKET_MS = 60 * MINUTE_MS; // hourly roll-up buckets
const DAY_MS = 24 * BUCKET_MS;
const EVENT_RETENTION_MS = 7 * DAY_MS;
const MAX_AGE_MS = 180 * DAY_MS; // prune older than ~6 months
const MAX_BUCKETS = 20000;
const MAX_EVENTS = 50000;
const PERSIST_DELAY_MS = 500;
const MAX_POINTS = 1500;
const AUTO_MAX_POINTS = 120;

const FIXED_GRANULARITY_MS = {
    '1m': MINUTE_MS,
    '5m': 5 * MINUTE_MS,
    '15m': 15 * MINUTE_MS,
    '30m': 30 * MINUTE_MS,
    hour: BUCKET_MS,
    '6h': 6 * BUCKET_MS,
    '12h': 12 * BUCKET_MS
};
const GRANULARITIES = ['1m', '5m', '15m', '30m', 'hour', '6h', '12h', 'day', 'week', 'month'];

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

function emptyState() {
    return { version: 2, events: [], buckets: [] };
}

function load() {
    if (state) return state;
    try {
        const parsed = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
        if (parsed && typeof parsed === 'object') {
            state = {
                version: 2,
                events: Array.isArray(parsed.events) ? parsed.events : [],
                buckets: Array.isArray(parsed.buckets) ? parsed.buckets : []
            };
        } else {
            state = emptyState();
        }
    } catch {
        state = emptyState();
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

// ---------------------------------------------------------------------------
// Time bucketing (aligned to local time so "today"/"15 minutes" match the
// user's wall clock, including half-hour timezones such as UTC+3:30).
// ---------------------------------------------------------------------------

function localOffsetMs(ms) {
    return -new Date(ms).getTimezoneOffset() * MINUTE_MS;
}

function groupStart(ms, granularity) {
    const fixed = FIXED_GRANULARITY_MS[granularity];
    if (fixed) {
        const offset = localOffsetMs(ms);
        return Math.floor((ms + offset) / fixed) * fixed - offset;
    }
    const d = new Date(ms);
    if (granularity === 'day') {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    }
    if (granularity === 'week') {
        const day = (d.getDay() + 6) % 7; // Monday = 0
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() - day).getTime();
    }
    if (granularity === 'month') {
        return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    }
    return groupStart(ms, 'hour');
}

function stepStart(start, granularity) {
    const fixed = FIXED_GRANULARITY_MS[granularity];
    if (fixed) return start + fixed;
    const d = new Date(start);
    if (granularity === 'day') {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    }
    if (granularity === 'week') {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime();
    }
    if (granularity === 'month') {
        return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    }
    return start + BUCKET_MS;
}

function estimatePoints(spanMs, granularity) {
    if (spanMs <= 0) return 1;
    const fixed = FIXED_GRANULARITY_MS[granularity];
    if (fixed) return Math.ceil(spanMs / fixed) + 1;
    if (granularity === 'day') return Math.ceil(spanMs / DAY_MS) + 1;
    if (granularity === 'week') return Math.ceil(spanMs / (7 * DAY_MS)) + 1;
    if (granularity === 'month') return Math.ceil(spanMs / (30 * DAY_MS)) + 1;
    return Infinity;
}

/** Pick the finest granularity that keeps the chart at <= maxPoints bars. */
function pickAutoGranularity(spanMs, maxPoints = AUTO_MAX_POINTS) {
    for (const granularity of GRANULARITIES) {
        if (granularity === 'month') return 'month';
        if (estimatePoints(spanMs, granularity) <= maxPoints) return granularity;
    }
    return 'month';
}

/** Coarsen an explicit granularity when the span would exceed maxPoints. */
function clampGranularity(requested, spanMs, maxPoints = MAX_POINTS) {
    const index = GRANULARITIES.indexOf(requested);
    if (index < 0) return null;
    if (estimatePoints(spanMs, requested) <= maxPoints) return requested;
    for (let i = index + 1; i < GRANULARITIES.length; i++) {
        const candidate = GRANULARITIES[i];
        if (candidate === 'month' || estimatePoints(spanMs, candidate) <= maxPoints) return candidate;
    }
    return 'month';
}

// ---------------------------------------------------------------------------
// Recording + roll-up
// ---------------------------------------------------------------------------

function addTotals(target, item) {
    target.requests += item.requests || 0;
    target.inputTokens += item.inputTokens || 0;
    target.outputTokens += item.outputTokens || 0;
    target.cacheReadTokens += item.cacheReadTokens || 0;
    target.cacheWriteTokens += item.cacheWriteTokens || 0;
    target.cacheReadOutputTokens += item.cacheReadOutputTokens || 0;
}

function mergeIntoBucket(current, event) {
    const start = groupStart(event.t, 'hour');
    const key = event.keyId || null;
    const model = event.model || null;
    let bucket = current.buckets.find((entry) =>
        entry.start === start
        && (entry.keyId || null) === key
        && (entry.model || null) === model
    );
    if (!bucket) {
        bucket = {
            start,
            keyId: key,
            model,
            requests: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            cacheReadOutputTokens: 0
        };
        current.buckets.push(bucket);
    }
    addTotals(bucket, { ...event, requests: 1 });
}

function rollup(current, now) {
    if (!current.events.length) return;
    const cutoff = now - EVENT_RETENTION_MS;
    const kept = [];
    let rolled = false;
    for (const event of current.events) {
        if (event.t < cutoff) {
            mergeIntoBucket(current, event);
            rolled = true;
        } else {
            kept.push(event);
        }
    }
    if (rolled) current.events = kept;
    // Hard cap: if a flood of events still exceeds MAX_EVENTS, roll the oldest.
    if (current.events.length > MAX_EVENTS) {
        current.events.sort((a, b) => a.t - b.t);
        const overflow = current.events.splice(0, current.events.length - MAX_EVENTS);
        for (const event of overflow) mergeIntoBucket(current, event);
    }
}

function prune(current, now) {
    const cutoff = now - MAX_AGE_MS;
    if (current.buckets.length > MAX_BUCKETS || current.buckets.some((b) => b.start < cutoff)) {
        current.buckets = current.buckets
            .filter((bucket) => bucket.start >= cutoff)
            .sort((a, b) => a.start - b.start)
            .slice(-MAX_BUCKETS);
    }
}

/**
 * Record one completed request's tokens against a key (by stable id) and the
 * resolved upstream model. `usage` may be either our normalised shape or a raw
 * OpenAI-style usage object; `normalizeUsage` handles the latter.
 */
function record({ keyId = null, model = null, usage = null, at = Date.now() } = {}) {
    const current = load();
    const normalized = usage && 'cacheReadTokens' in usage
        ? { ...EMPTY_USAGE(), ...usage }
        : normalizeUsage(usage);
    const key = keyId || null;
    current.events.push({
        t: at,
        keyId: key,
        model: model || null,
        requests: 1,
        inputTokens: normalized.inputTokens || 0,
        outputTokens: normalized.outputTokens || 0,
        cacheReadTokens: normalized.cacheReadTokens || 0,
        cacheWriteTokens: normalized.cacheWriteTokens || 0,
        cacheReadOutputTokens: normalized.cacheReadOutputTokens || 0
    });
    const now = Math.max(at, Date.now());
    rollup(current, now);
    prune(current, now);
    schedulePersist();
    return current.events[current.events.length - 1];
}

// ---------------------------------------------------------------------------
// Range + summary
// ---------------------------------------------------------------------------

const RANGE_ALIASES = {
    hour: 1 * BUCKET_MS,
    '6h': 6 * BUCKET_MS,
    '12h': 12 * BUCKET_MS,
    day: 24 * BUCKET_MS,
    '3d': 3 * DAY_MS,
    week: 7 * DAY_MS,
    '2w': 14 * DAY_MS,
    month: 30 * DAY_MS,
    year: 365 * DAY_MS,
    all: Infinity
};

function startOfLocalDay(ms) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function parseRange(value, now = Date.now()) {
    const text = String(value ?? 'day').trim().toLowerCase();
    if (text === 'today') return startOfLocalDay(now);
    if (text === 'yesterday') {
        const d = new Date(now);
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime();
    }
    if (RANGE_ALIASES[text] !== undefined) {
        return RANGE_ALIASES[text] === Infinity ? 0 : now - RANGE_ALIASES[text];
    }
    const explicit = Number(text);
    if (Number.isFinite(explicit) && explicit >= 0) return explicit;
    return now - RANGE_ALIASES.day;
}

/** Resolve a named range into an explicit `{ from, to }` (epoch ms). */
function resolveRange(value, now = Date.now()) {
    const text = String(value ?? 'day').trim().toLowerCase();
    if (text === 'today') return { from: startOfLocalDay(now), to: now };
    if (text === 'yesterday') {
        return { from: parseRange('yesterday', now), to: startOfLocalDay(now) };
    }
    if (text === 'all') return { from: now - MAX_AGE_MS, to: now };
    return { from: parseRange(text, now), to: now };
}

function emptyRow(extra = {}) {
    return {
        ...extra,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        cacheReadOutputTokens: 0
    };
}

function pointFor(map, start) {
    let point = map.get(start);
    if (!point) {
        point = emptyRow({ start });
        map.set(start, point);
    }
    return point;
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

function sumPoints(points) {
    let total = 0;
    for (const point of points) total += point.totalTokens || 0;
    return total;
}

/**
 * Summarise usage between `from` and `to` (epoch ms, half-open), optionally
 * filtered to one key (id) and/or one model. `granularity` is one of
 * GRANULARITIES or 'auto' (finest granularity keeping the chart readable).
 *
 * The main `series` is zero-filled across the whole range; per-key, per-model
 * and key-model timelines stay sparse. `byKeyModel` gives key -> models
 * breakdown. If an explicit granularity would exceed MAX_POINTS, it is
 * coarsened and reported in `granularity` (with `requestedGranularity`).
 */
function summary({
    from = 0,
    to = Date.now(),
    keyId = undefined,
    model = undefined,
    granularity = 'auto'
} = {}) {
    const current = load();
    const endAt = Number.isFinite(to) ? to : Date.now();
    const startAt = Number.isFinite(from) ? from : 0;
    const spanMs = Math.max(0, endAt - startAt);

    const requestedText = String(granularity ?? 'auto').trim();
    const requestedValid = GRANULARITIES.includes(requestedText) ? requestedText : null;
    const used = requestedValid
        ? (clampGranularity(requestedValid, spanMs) || 'hour')
        : pickAutoGranularity(spanMs);

    const totals = emptyRow();
    const byModel = new Map();
    const byKey = new Map();
    const series = new Map();
    const seriesByKey = new Map();
    const seriesByModel = new Map();
    const byKeyModel = new Map();
    const seriesByKeyModel = new Map();

    const matchesFilter = (itemKey, itemModel) => {
        if (keyId !== undefined && keyId !== null && (itemKey || null) !== keyId) return false;
        if (model !== undefined && model !== null && (itemModel || null) !== model) return false;
        return true;
    };

    const addItem = (item, at) => {
        addTotals(totals, item);

        const modelKey = item.model || 'unknown';
        let modelRow = byModel.get(modelKey);
        if (!modelRow) {
            modelRow = emptyRow({ model: modelKey });
            byModel.set(modelKey, modelRow);
        }
        addTotals(modelRow, item);

        const rawKey = item.keyId || null;
        const keyKey = rawKey || '__none__';
        let keyRow = byKey.get(keyKey);
        if (!keyRow) {
            keyRow = emptyRow({ keyId: rawKey });
            byKey.set(keyKey, keyRow);
        }
        addTotals(keyRow, item);

        const pointStart = groupStart(at, used);
        addTotals(pointFor(series, pointStart), item);

        let keySeries = seriesByKey.get(keyKey);
        if (!keySeries) {
            keySeries = { keyId: rawKey, points: new Map() };
            seriesByKey.set(keyKey, keySeries);
        }
        addTotals(pointFor(keySeries.points, pointStart), item);

        let modelSeries = seriesByModel.get(modelKey);
        if (!modelSeries) {
            modelSeries = { model: modelKey, points: new Map() };
            seriesByModel.set(modelKey, modelSeries);
        }
        addTotals(pointFor(modelSeries.points, pointStart), item);

        let keyBreakdown = byKeyModel.get(keyKey);
        if (!keyBreakdown) {
            keyBreakdown = { keyId: rawKey, models: new Map() };
            byKeyModel.set(keyKey, keyBreakdown);
        }
        let modelInKey = keyBreakdown.models.get(modelKey);
        if (!modelInKey) {
            modelInKey = emptyRow({ model: modelKey });
            keyBreakdown.models.set(modelKey, modelInKey);
        }
        addTotals(modelInKey, item);

        let keyModelSeries = seriesByKeyModel.get(keyKey);
        if (!keyModelSeries) {
            keyModelSeries = { keyId: rawKey, models: new Map() };
            seriesByKeyModel.set(keyKey, keyModelSeries);
        }
        let modelPoints = keyModelSeries.models.get(modelKey);
        if (!modelPoints) {
            modelPoints = { model: modelKey, points: new Map() };
            keyModelSeries.models.set(modelKey, modelPoints);
        }
        addTotals(pointFor(modelPoints.points, pointStart), item);
    };

    // Recent events: exact timestamps.
    for (const event of current.events) {
        if (!(event.t >= startAt && event.t < endAt)) continue;
        if (!matchesFilter(event.keyId, event.model)) continue;
        addItem({ ...event, requests: 1 }, event.t);
    }

    // Older hourly roll-ups: overlap with [startAt, endAt). Only rolled-up
    // data lives here; recent data is all in events.
    for (const bucket of current.buckets) {
        if (!(bucket.start < endAt && bucket.start + BUCKET_MS > startAt)) continue;
        if (!matchesFilter(bucket.keyId, bucket.model)) continue;
        addItem({ ...bucket, requests: bucket.requests || 0 }, bucket.start);
    }

    function finalizePoints(points) {
        return [...points.values()]
            .sort((a, b) => a.start - b.start)
            .map(finalize);
    }

    function sortByTotal(rows) {
        return rows.sort((a, b) => b.totalTokens - a.totalTokens);
    }

    // Dense zero-filled main series across [startAt, endAt).
    const dense = [];
    if (endAt > startAt) {
        const firstStart = groupStart(startAt, used);
        const lastStart = groupStart(endAt - 1, used);
        let cursor = firstStart;
        let guard = 0;
        while (cursor <= lastStart && guard < MAX_POINTS + 10) {
            dense.push(finalize(series.get(cursor) || emptyRow({ start: cursor })));
            const next = stepStart(cursor, used);
            if (!(next > cursor)) break;
            cursor = next;
            guard++;
        }
    }

    const finalByModel = sortByTotal([...byModel.values()].map(finalize));
    const finalByKey = sortByTotal([...byKey.values()].map(finalize));
    const finalSeriesByKey = [...seriesByKey.values()]
        .map((entry) => ({
            keyId: entry.keyId,
            points: finalizePoints(entry.points)
        }))
        .sort((a, b) => sumPoints(b.points) - sumPoints(a.points));
    const finalSeriesByModel = [...seriesByModel.values()]
        .map((entry) => ({
            model: entry.model,
            points: finalizePoints(entry.points)
        }))
        .sort((a, b) => sumPoints(b.points) - sumPoints(a.points));
    const finalByKeyModel = [...byKeyModel.values()]
        .map((entry) => ({
            keyId: entry.keyId,
            models: sortByTotal([...entry.models.values()].map(finalize))
        }))
        .sort((a, b) => sumPoints(b.models) - sumPoints(a.models));
    const finalSeriesByKeyModel = [...seriesByKeyModel.values()]
        .map((entry) => ({
            keyId: entry.keyId,
            models: [...entry.models.values()]
                .map((modelEntry) => ({
                    model: modelEntry.model,
                    points: finalizePoints(modelEntry.points)
                }))
                .sort((a, b) => sumPoints(b.points) - sumPoints(a.points))
        }))
        .sort((a, b) => sumPoints(b.models.flatMap((m) => m.points)) - sumPoints(a.models.flatMap((m) => m.points)));

    return {
        from: startAt,
        to: endAt,
        granularity: used,
        requestedGranularity: requestedValid || 'auto',
        totals: finalize(totals),
        byModel: finalByModel,
        byKey: finalByKey,
        byKeyModel: finalByKeyModel,
        series: dense,
        seriesByKey: finalSeriesByKey,
        seriesByModel: finalSeriesByModel,
        seriesByKeyModel: finalSeriesByKeyModel
    };
}

/**
 * Suggested granularity for a named range ('auto'): the finest granularity
 * whose bar count stays readable.
 */
function defaultGranularity(value, now = Date.now()) {
    const text = String(value ?? 'day').trim().toLowerCase();
    if (text === 'today' || text === 'yesterday') return pickAutoGranularity(DAY_MS);
    const span = RANGE_ALIASES[text];
    if (span === undefined) return pickAutoGranularity(DAY_MS);
    return pickAutoGranularity(span === Infinity ? 365 * DAY_MS : span);
}

function reset() {
    state = emptyState();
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
    resolveRange,
    defaultGranularity,
    groupStart,
    pickAutoGranularity,
    flush,
    reset,
    USAGE_FILE,
    BUCKET_MS,
    EVENT_RETENTION_MS,
    MAX_POINTS,
    RANGE_ALIASES,
    GRANULARITIES
};
