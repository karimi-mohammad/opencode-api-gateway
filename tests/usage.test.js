'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CCOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ccop-usage-'));

const usage = require('../lib/usage');

test.beforeEach(() => usage.reset());

test('normalizeUsage splits cache hits out of the prompt total', () => {
    const normalized = usage.normalizeUsage({
        prompt_tokens: 1000,
        completion_tokens: 200,
        prompt_tokens_details: { cached_tokens: 600 }
    });
    assert.deepStrictEqual(normalized, {
        inputTokens: 400,
        outputTokens: 200,
        cacheReadTokens: 600,
        cacheWriteTokens: 0,
        cacheReadOutputTokens: 0
    });
});

test('cache totals cannot exceed the prompt or make fresh input negative', () => {
    const normalized = usage.normalizeUsage({
        prompt_tokens: 100,
        completion_tokens: 5,
        prompt_tokens_details: { cached_tokens: 80 },
        cache_creation_input_tokens: 50
    });
    assert.strictEqual(normalized.cacheReadTokens, 80);
    assert.strictEqual(normalized.cacheWriteTokens, 20);
    assert.strictEqual(normalized.inputTokens, 0);
});

test('records accumulate per key and model inside the same hour bucket', () => {
    const at = Date.UTC(2026, 11, 23, 10, 15);
    usage.record({ keyId: 'key-a', model: 'mimo-free', usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } }, at });
    usage.record({ keyId: 'key-a', model: 'mimo-free', usage: { prompt_tokens: 200, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 150 } }, at: at + 60 * 60 * 1000 });
    usage.record({ keyId: 'key-b', model: 'deepseek-free', usage: { prompt_tokens: 50, completion_tokens: 5 }, at });

    const report = usage.summary({ from: at - 1, to: at + 3 * 60 * 60 * 1000 });
    assert.strictEqual(report.totals.requests, 3);
    assert.strictEqual(report.totals.inputTokens, 60 + 50 + 50);
    assert.strictEqual(report.totals.cacheReadTokens, 40 + 150 + 0);
    assert.strictEqual(report.totals.outputTokens, 10 + 20 + 5);
    assert.strictEqual(report.totals.totalTokens, 60 + 50 + 50 + 40 + 150 + 35);

    const keyA = report.byKey.find((row) => row.keyId === 'key-a');
    assert.strictEqual(keyA.requests, 2);
    assert.strictEqual(keyA.inputTokens, 110);
    assert.strictEqual(keyA.cacheReadTokens, 190);
    assert.strictEqual(report.byModel.find((row) => row.model === 'deepseek-free').requests, 1);
});

test('summary filters by key, model and time range, and groups chart points', () => {
    const day1 = new Date(2026, 11, 20, 8, 0, 0, 0).getTime();
    const day2 = new Date(2026, 11, 21, 9, 0, 0, 0).getTime();
    usage.record({ keyId: 'k1', model: 'a', usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: day1 });
    usage.record({ keyId: 'k2', model: 'b', usage: { inputTokens: 20, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: day1 + 3600 * 1000 });
    usage.record({ keyId: 'k1', model: 'a', usage: { inputTokens: 30, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: day2 });

    const onlyKey = usage.summary({ from: 0, to: day2 + 1, keyId: 'k1' });
    assert.strictEqual(onlyKey.totals.inputTokens, 40);
    assert.strictEqual(onlyKey.totals.requests, 2);

    const onlyModel = usage.summary({ from: 0, to: day2 + 1, model: 'b' });
    assert.strictEqual(onlyModel.totals.inputTokens, 20);

    // Dense zero-filled hourly series from local 08:00 on day 1 to local 09:00 on day 2: 26 slots.
    const hourly = usage.summary({ from: day1, to: day2 + 1, granularity: 'hour' });
    assert.strictEqual(hourly.series.length, 26);
    assert.strictEqual(hourly.series[0].start, day1);
    assert.strictEqual(hourly.series[0].inputTokens, 10);
    assert.strictEqual(hourly.series[1].inputTokens, 20);
    assert.strictEqual(hourly.series[25].start, day2);
    assert.strictEqual(hourly.series[25].inputTokens, 30);

    const daily = usage.summary({ from: day1, to: day2 + 1, granularity: 'day' });
    assert.strictEqual(daily.series.length, 2);
    assert.strictEqual(daily.series[0].inputTokens, 30);
    assert.strictEqual(daily.series[1].inputTokens, 30);

    const bounded = usage.summary({ from: day2 - 1, to: day2 + 1 });
    assert.strictEqual(bounded.totals.requests, 1);
});

test('cache hit rate is cache reads over all prompt tokens', () => {
    usage.record({ keyId: 'k', model: 'm', usage: { inputTokens: 25, outputTokens: 5, cacheReadTokens: 75, cacheWriteTokens: 0 } });
    const report = usage.summary({ from: 0, to: Date.now() + 1000 });
    assert.strictEqual(report.totals.cacheHitRate, 75);
});

test('data persists to disk: recent events stay raw, older events roll into hourly buckets', () => {
    const now = Date.now();
    usage.record({ keyId: 'recent', model: 'm', usage: { inputTokens: 5, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: now });
    usage.record({ keyId: 'persist', model: 'm', usage: { inputTokens: 7, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: now - 8 * 24 * 60 * 60 * 1000 });
    usage.flush();
    const raw = JSON.parse(fs.readFileSync(usage.USAGE_FILE, 'utf8'));
    assert.ok(Array.isArray(raw.events));
    assert.ok(raw.events.some((event) => event.keyId === 'recent' && event.inputTokens === 5));
    assert.ok(!raw.events.some((event) => event.keyId === 'persist'));
    assert.ok(Array.isArray(raw.buckets));
    assert.ok(raw.buckets.some((bucket) => bucket.keyId === 'persist' && bucket.inputTokens === 7));
});

test('parseRange understands aliases and explicit timestamps', () => {
    const now = 10_000_000_000;
    assert.strictEqual(usage.parseRange('day', now), now - 24 * 60 * 60 * 1000);
    assert.strictEqual(usage.parseRange('all', now), 0);
    assert.strictEqual(usage.parseRange(String(now - 5000), now), now - 5000);
    assert.strictEqual(usage.defaultGranularity('month'), '12h');
    assert.strictEqual(usage.defaultGranularity('day'), '15m');
    assert.strictEqual(usage.defaultGranularity('year'), 'week');
});

test('resolveRange today/yesterday and 15-minute slots within today', () => {
    const now = new Date(2026, 11, 23, 10, 45, 0, 0).getTime();
    const midnight = new Date(2026, 11, 23, 0, 0, 0, 0).getTime();
    assert.deepStrictEqual(usage.resolveRange('today', now), { from: midnight, to: now });
    assert.deepStrictEqual(usage.resolveRange('yesterday', now), {
        from: new Date(2026, 11, 22, 0, 0, 0, 0).getTime(),
        to: midnight
    });

    const early = new Date(2026, 11, 23, 10, 7, 0, 0).getTime();
    const late = new Date(2026, 11, 23, 10, 22, 0, 0).getTime();
    usage.record({ keyId: 'k1', model: 'm', usage: { inputTokens: 11, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: early });
    usage.record({ keyId: 'k1', model: 'm', usage: { inputTokens: 22, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: late });

    const range = usage.resolveRange('today', now);
    const report = usage.summary({ ...range, granularity: '15m' });
    assert.strictEqual(report.granularity, '15m');
    // 00:00 through 10:30 inclusive = 43 slots.
    assert.strictEqual(report.series.length, 43);
    assert.strictEqual(report.series[0].start, midnight);
    assert.strictEqual(report.series[40].start, new Date(2026, 11, 23, 10, 0, 0, 0).getTime());
    assert.strictEqual(report.series[40].inputTokens, 11);
    assert.strictEqual(report.series[41].start, new Date(2026, 11, 23, 10, 15, 0, 0).getTime());
    assert.strictEqual(report.series[41].inputTokens, 22);
    assert.strictEqual(report.series[42].inputTokens, 0);
    assert.strictEqual(report.seriesByKey[0].points.length, 2);

    // A coarser explicit granularity still works over the same range.
    const hourly = usage.summary({ ...range, granularity: 'hour' });
    assert.strictEqual(hourly.granularity, 'hour');
    assert.strictEqual(hourly.series.length, 11);
    assert.strictEqual(hourly.series[10].inputTokens, 33);

    // Explicit granularity is coarsened (and reported) when it exceeds MAX_POINTS.
    const clamped = usage.summary({ from: midnight - 6 * 24 * 60 * 60 * 1000, to: now, granularity: '1m' });
    assert.strictEqual(clamped.requestedGranularity, '1m');
    assert.notStrictEqual(clamped.granularity, '1m');
    assert.ok(clamped.series.length <= usage.MAX_POINTS);
});

test('summary exposes per-key and per-model timelines and key-model breakdowns', () => {
    const t1 = new Date(2026, 11, 21, 8, 0, 0, 0).getTime();
    const t2 = new Date(2026, 11, 21, 9, 0, 0, 0).getTime();
    usage.record({ keyId: 'k1', model: 'a', usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 30, cacheWriteTokens: 0 }, at: t1 });
    usage.record({ keyId: 'k1', model: 'b', usage: { inputTokens: 5, outputTokens: 1, cacheReadTokens: 5, cacheWriteTokens: 0 }, at: t1 + 30 * 60 * 1000 });
    usage.record({ keyId: 'k2', model: 'a', usage: { inputTokens: 7, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: t2 });

    const report = usage.summary({ from: t1, to: t2 + 60 * 60 * 1000, granularity: 'hour' });
    assert.strictEqual(report.series.length, 2);
    assert.strictEqual(report.seriesByKey.length, 2);
    assert.strictEqual(report.seriesByKey[0].keyId, 'k1');
    assert.strictEqual(report.seriesByKey[0].points.length, 1);
    assert.strictEqual(report.seriesByKey[0].points[0].inputTokens, 15);
    assert.strictEqual(report.seriesByModel.length, 2);
    assert.strictEqual(report.byKeyModel.length, 2);
    const k1 = report.byKeyModel.find((entry) => entry.keyId === 'k1');
    assert.deepStrictEqual(k1.models.map((m) => m.model).sort(), ['a', 'b']);
    const k1m = report.seriesByKeyModel.find((entry) => entry.keyId === 'k1');
    assert.strictEqual(k1m.models.length, 2);
    assert.ok(k1m.models.every((m) => m.points.length === 1));
});

test('weekly granularity groups by local week starting Monday', () => {
    const monday = new Date(2026, 11, 21, 0, 0, 0, 0).getTime(); // 2026-12-21 is a Monday
    usage.record({ keyId: 'k', model: 'm', usage: { inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: monday + 3600 * 1000 });
    usage.record({ keyId: 'k', model: 'm', usage: { inputTokens: 2, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: new Date(2026, 11, 24, 5, 0, 0, 0).getTime() });
    usage.record({ keyId: 'k', model: 'm', usage: { inputTokens: 4, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: new Date(2026, 11, 28, 1, 0, 0, 0).getTime() });

    const report = usage.summary({ from: monday, to: new Date(2027, 0, 2, 0, 0, 0, 0).getTime(), granularity: 'week' });
    assert.strictEqual(report.series.length, 2);
    assert.strictEqual(report.series[0].start, monday);
    assert.strictEqual(report.series[0].inputTokens, 3);
    assert.strictEqual(report.series[1].start, new Date(2026, 11, 28, 0, 0, 0, 0).getTime());
    assert.strictEqual(report.series[1].inputTokens, 4);
});
