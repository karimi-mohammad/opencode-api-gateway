'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { EventEmitter } = require('events');

process.env.CCOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ccop-usage-int-'));
process.env.CCOP_PROXY_URL = 'none';
process.env.QUIET = '1';

// Stub https.request so the gateway believes upstream answered with SSE usage
// containing cache-hit details. The real network is never touched.
function stubUpstream() {
    const original = https.request;
    const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\n`,
        `data: ${JSON.stringify({
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: {
                prompt_tokens: 1000,
                completion_tokens: 50,
                prompt_tokens_details: { cached_tokens: 600 }
            }
        })}\n\n`,
        'data: [DONE]\n\n'
    ].join('');
    https.request = (options, onResponse) => {
        const request = new EventEmitter();
        request.setTimeout = () => {};
        request.write = () => true;
        request.end = () => {
            const response = new EventEmitter();
            response.statusCode = 200;
            response.headers = { 'content-type': 'text/event-stream' };
            response.destroy = () => {};
            onResponse(response);
            setImmediate(() => {
                response.emit('data', Buffer.from(sse));
                response.emit('end');
            });
        };
        request.destroy = () => {};
        return request;
    };
    return () => { https.request = original; };
}

const { createServer } = require('../proxy');
const usage = require('../lib/usage');

function post(server, method, urlPath, body, headers = {}) {
    const data = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port: server.address().port,
            path: urlPath,
            method,
            headers: {
                ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
                ...headers
            }
        }, (res) => {
            let text = '';
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body: text }));
        });
        req.on('error', reject);
        req.end(data);
    });
}

test('chat calls record cache-hit tokens per API key and the usage API reports them', async (t) => {
    usage.reset();
    const restore = stubUpstream();
    t.after(restore);

    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    const created = await post(server, 'POST', '/api/keys', { name: 'usage-key' });
    const { key, record } = JSON.parse(created.body);
    const auth = { Authorization: `Bearer ${key}` };

    // Anthropic streaming request
    const anthropic = await post(server, 'POST', '/v1/messages', {
        model: 'mimo-v2.6-flash-free',
        stream: true,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'hi' }]
    }, auth);
    assert.strictEqual(anthropic.status, 200);

    // OpenAI non-streaming request
    const openai = await post(server, 'POST', '/v1/chat/completions', {
        model: 'mimo-v2.6-flash-free',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }]
    }, auth);
    assert.strictEqual(openai.status, 200);

    usage.flush();
    const report = JSON.parse((await post(server, 'GET', '/api/usage?range=day')).body);
    assert.strictEqual(report.ok, true);
    assert.strictEqual(report.totals.requests, 2);
    assert.strictEqual(report.totals.inputTokens, 800); // 2 * (1000 - 600)
    assert.strictEqual(report.totals.cacheReadTokens, 1200);
    assert.strictEqual(report.totals.outputTokens, 100);
    assert.strictEqual(report.totals.cacheHitRate, 60);

    const byKey = report.byKey.find((row) => row.keyId === record.id);
    assert.strictEqual(byKey.requests, 2);
    assert.strictEqual(byKey.cacheReadTokens, 1200);
    assert.ok(report.keys.some((entry) => entry.id === record.id && entry.name === 'usage-key'));
    assert.ok(Array.isArray(report.series) && report.series.length >= 1);

    // Range and timeframe are independent: today at 15-minute slots.
    const todayAt15 = JSON.parse((await post(server, 'GET', '/api/usage?range=today&granularity=15m')).body);
    assert.strictEqual(todayAt15.ok, true);
    assert.strictEqual(todayAt15.granularity, '15m');
    assert.ok(todayAt15.series.length >= 1 && todayAt15.series.length <= 97);
    assert.strictEqual(todayAt15.totals.requests, 2);
    const todayAt15Sum = todayAt15.series.reduce((sum, p) => sum + p.cacheReadTokens, 0);
    assert.strictEqual(todayAt15Sum, 1200);
});
