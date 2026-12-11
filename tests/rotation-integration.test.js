'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { setTimeout: delay } = require('node:timers/promises');

// Isolate storage before config is read. Egress points at a closed port so the
// real upstream call fails fast and never leaves the machine.
process.env.CCOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ccop-rotation-'));
process.env.CCOP_PROXY_URL = 'http://127.0.0.1:1';
process.env.QUIET = '1';

const { createServer, notifyUpstream429, rotationStatus } = require('../proxy');
const settings = require('../lib/settings');
const rotation = require('../lib/rotation');

test.beforeEach(() => {
    rotation.reset();
    settings.updateSettings({ rotationHook: { url: '', cooldownSeconds: 60 } });
});

test('a 429 notification calls the configured hook once per cooldown', async (t) => {
    const calls = [];
    const hook = http.createServer((req, res) => {
        calls.push({ method: req.method, url: req.url });
        res.writeHead(200);
        res.end('rotated');
    });
    await new Promise((resolve) => hook.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((done) => hook.close(done)));

    const url = `http://127.0.0.1:${hook.address().port}/rotate`;
    settings.updateSettings({ rotationHook: { url, cooldownSeconds: 60 } });

    notifyUpstream429({ statusCode: 429, overloaded: true, attempt: 1 });
    notifyUpstream429({ statusCode: 429, overloaded: true, attempt: 2 });
    notifyUpstream429({ statusCode: 429, overloaded: false, attempt: 3 });
    await delay(250);

    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].method, 'GET');
    assert.strictEqual(calls[0].url, '/rotate');
});

test('with no hook configured a 429 is ignored', async () => {
    notifyUpstream429({ statusCode: 429, overloaded: true, attempt: 1 });
    await delay(50);
    assert.strictEqual(rotationStatus().url, '');
});

test('the cooldown never delays a proxied request', async (t) => {
    // A hook that hangs forever: if the gateway waited on it, the chat request
    // would never finish. The proxy must answer regardless.
    const hook = http.createServer(() => { /* never respond */ });
    await new Promise((resolve) => hook.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((done) => { hook.closeAllConnections?.(); hook.close(done); }));

    settings.updateSettings({
        rotationHook: { url: `http://127.0.0.1:${hook.address().port}/rotate`, cooldownSeconds: 60 }
    });

    // Consume the cooldown window with the first 429, so the second one is
    // skipped: the gateway still answers both.
    notifyUpstream429({ statusCode: 429, overloaded: true, attempt: 1 });
    notifyUpstream429({ statusCode: 429, overloaded: true, attempt: 2 });

    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    const started = Date.now();
    const res = await new Promise((resolve, reject) => {
        const body = JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }] });
        const req = http.request({
            host: '127.0.0.1',
            port: server.address().port,
            path: '/v1/chat/completions',
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
        }, (response) => {
            let text = '';
            response.on('data', (chunk) => { text += chunk; });
            response.on('end', () => resolve({ status: response.statusCode, text }));
        });
        req.on('error', reject);
        req.end(body);
    });

    // The request went to the (dead) upstream and came back as a gateway error;
    // it was not held hostage by the hanging hook.
    assert.strictEqual(res.status, 502);
    assert.ok(Date.now() - started < 5000, 'request must not wait on the hook');
});

test('the dashboard can read and update the hook without exposing secrets', async (t) => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    const call = (method, urlPath, body) => new Promise((resolve, reject) => {
        const data = body === undefined ? null : JSON.stringify(body);
        const req = http.request({
            host: '127.0.0.1',
            port: server.address().port,
            path: urlPath,
            method,
            headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}
        }, (res) => {
            let text = '';
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(data);
    });

    const saved = await call('POST', '/api/settings', {
        rotationHook: { url: 'http://127.0.0.1:9/rotate', cooldownSeconds: 15 }
    });
    assert.strictEqual(saved.status, 200);
    assert.strictEqual(saved.body.settings.rotationHook.url, 'http://127.0.0.1:9/rotate');
    assert.strictEqual(saved.body.settings.rotationHook.cooldownSeconds, 15);
    assert.strictEqual(saved.body.rotation.cooldownSeconds, 15);

    const read = await call('GET', '/api/settings');
    assert.strictEqual(read.body.consoleLogging, true);
    assert.strictEqual(read.body.settings.rotationHook.url, 'http://127.0.0.1:9/rotate');

    const bad = await call('POST', '/api/settings', {
        rotationHook: { url: 'not-a-url', cooldownSeconds: 15 }
    });
    assert.strictEqual(bad.status, 400);
    assert.match(bad.body.error, /URL/);
});
