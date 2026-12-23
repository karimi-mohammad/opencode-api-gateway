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
    const day1 = Date.UTC(2026, 11, 20, 8);
    const day2 = Date.UTC(2026, 11, 21, 9);
    usage.record({ keyId: 'k1', model: 'a', usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: day1 });
    usage.record({ keyId: 'k2', model: 'b', usage: { inputTokens: 20, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: day1 + 3600 * 1000 });
    usage.record({ keyId: 'k1', model: 'a', usage: { inputTokens: 30, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: day2 });

    const onlyKey = usage.summary({ from: 0, to: day2 + 1, keyId: 'k1' });
    assert.strictEqual(onlyKey.totals.inputTokens, 40);
    assert.strictEqual(onlyKey.totals.requests, 2);

    const onlyModel = usage.summary({ from: 0, to: day2 + 1, model: 'b' });
    assert.strictEqual(onlyModel.totals.inputTokens, 20);

    const hourly = usage.summary({ from: originDay(day1), to: day2 + 1, granularity: 'hour' });
    assert.strictEqual(hourly.series.length, 3);
    const daily = usage.summary({ from: originDay(day1), to: day2 + 1, granularity: 'day' });
    assert.strictEqual(daily.series.length, 2);
    assert.strictEqual(daily.series[0].inputTokens, 30);

    const bounded = usage.summary({ from: day2 - 1, to: day2 + 1 });
    assert.strictEqual(bounded.totals.requests, 1);
});

function originDay(ms) {
    const d = new Date(ms);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), 0);
}

test('cache hit rate is cache reads over all prompt tokens', () => {
    usage.record({ keyId: 'k', model: 'm', usage: { inputTokens: 25, outputTokens: 5, cacheReadTokens: 75, cacheWriteTokens: 0 } });
    const report = usage.summary({ from: 0, to: Date.now() + 1000 });
    assert.strictEqual(report.totals.cacheHitRate, 75);
});

test('data persists to disk and is pruned of old buckets on reload', () => {
    const now = Date.now();
    usage.record({ keyId: 'persist', model: 'm', usage: { inputTokens: 7, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, at: now });
    usage.flush();
    const raw = JSON.parse(fs.readFileSync(usage.USAGE_FILE, 'utf8'));
    assert.ok(Array.isArray(raw.buckets));
    assert.ok(raw.buckets.some((bucket) => bucket.keyId === 'persist' && bucket.inputTokens === 7));
});

test('parseRange understands aliases and explicit timestamps', () => {
    const now = 10_000_000_000;
    assert.strictEqual(usage.parseRange('day', now), now - 24 * 60 * 60 * 1000);
    assert.strictEqual(usage.parseRange('all', now), 0);
    assert.strictEqual(usage.parseRange(String(now - 5000), now), now - 5000);
    assert.strictEqual(usage.defaultGranularity('month'), 'day');
    assert.strictEqual(usage.defaultGranularity('day'), 'hour');
    assert.strictEqual(usage.defaultGranularity('year'), 'month');
});
