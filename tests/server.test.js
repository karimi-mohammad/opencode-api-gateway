'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

// Isolate storage and point egress at a closed port so every upstream call
// fails fast without touching the network.
process.env.CCOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ccop-server-'));
process.env.CCOP_PROXY_URL = 'http://127.0.0.1:1';
process.env.QUIET = '1';

const { setTimeout: delay } = require('node:timers/promises');
const { createServer } = require('../proxy');

function request(server, method, urlPath, body) {
    const { port } = server.address();
    const data = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: urlPath,
            method,
            headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}
        }, (res) => {
            let text = '';
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body: text }));
        });
        req.on('error', reject);
        req.end(data);
    });
}

test('a failing upstream on the dashboard model test answers instead of crashing', async (t) => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    const res = await request(server, 'POST', '/api/health/model', {
        model: 'definitely-not-a-model',
        prompt: 'Reply with the single word: pong'
    });

    assert.strictEqual(res.status, 200);
    const payload = JSON.parse(res.body);
    assert.strictEqual(payload.ok, false);
    assert.match(payload.error, /ECONNREFUSED|timed out|refused/i);
});

test('a malformed model test payload is tolerated', async (t) => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    const res = await request(server, 'POST', '/api/health/model', {
        model: { nested: true },
        prompt: { not: 'a string' }
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(JSON.parse(res.body).ok, false);
});

test('async chat handlers stay inside the router try/catch', async (t) => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    const anthropic = await request(server, 'POST', '/v1/messages', {
        model: 'claude-sonnet-4',
        max_tokens: 8,
        messages: [{ role: 'user', content: 'hi' }]
    });
    assert.strictEqual(anthropic.status, 502);

    const openai = await request(server, 'POST', '/v1/chat/completions', {
        model: 'x',
        messages: [{ role: 'user', content: 'hi' }]
    });
    assert.strictEqual(openai.status, 502);
});

test('the server still serves health after failed probes', async (t) => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    await request(server, 'GET', '/api/models?force=1');
    await request(server, 'GET', '/api/health/upstream');
    await request(server, 'POST', '/api/health/model', { model: 'x' });
    await delay(50);

    const health = await request(server, 'GET', '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(JSON.parse(health.body).ok, true);
});
