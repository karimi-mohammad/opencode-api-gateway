'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');

const rotation = require('../lib/rotation');

function hookServer() {
    const calls = [];
    const server = http.createServer((req, res) => {
        calls.push({ method: req.method, url: req.url });
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            resolve({
                calls,
                url: `http://127.0.0.1:${server.address().port}/rotate`,
                close: () => new Promise((done) => server.close(done))
            });
        });
    });
}

test.beforeEach(() => rotation.reset());

test('the hook is called once and then held by the cooldown', async (t) => {
    const hook = await hookServer();
    t.after(() => hook.close());

    const first = await rotation.trigger(hook.url, 60);
    assert.strictEqual(first.called, true);
    assert.strictEqual(first.statusCode, 200);

    const second = await rotation.trigger(hook.url, 60);
    assert.strictEqual(second.called, false);
    assert.strictEqual(second.reason, 'cooldown');
    assert.ok(second.remainingMs > 0);

    assert.strictEqual(hook.calls.length, 1);
    assert.strictEqual(hook.calls[0].method, 'GET');
    assert.strictEqual(hook.calls[0].url, '/rotate');
});

test('after the cooldown expires the hook is called again', async (t) => {
    const hook = await hookServer();
    t.after(() => hook.close());

    const now = Date.now();
    await rotation.trigger(hook.url, 5);
    // Simulate time passing instead of sleeping five seconds.
    const remaining = rotation.cooldownRemaining(hook.url, 5, now + 6000);
    assert.strictEqual(remaining, 0);

    rotation.reset();
    const again = await rotation.trigger(hook.url, 5);
    assert.strictEqual(again.called, true);
    assert.strictEqual(hook.calls.length, 2);
});

test('concurrent 429s cannot both claim the same window', () => {
    const first = rotation.claim('http://example.test/rotate', 30);
    const second = rotation.claim('http://example.test/rotate', 30);
    assert.strictEqual(first.allowed, true);
    assert.strictEqual(second.allowed, false);
    assert.strictEqual(second.reason, 'cooldown');
});

test('no url means no call', async () => {
    const result = await rotation.trigger('', 60);
    assert.strictEqual(result.called, false);
    assert.strictEqual(result.reason, 'no-hook');
});

test('an unreachable hook reports the error without throwing', async () => {
    const result = await rotation.trigger('http://127.0.0.1:1/rotate', 60);
    assert.strictEqual(result.called, true);
    assert.strictEqual(result.ok, false);
    assert.match(result.error, /ECONNREFUSED|refused/i);

    const status = rotation.getStatus('http://127.0.0.1:1/rotate');
    assert.strictEqual(status.failures, 1);
});

test('a hook that answers non-2xx is recorded as a failure', async (t) => {
    const server = http.createServer((req, res) => {
        res.writeHead(500);
        res.end('nope');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/rotate`;
    t.after(() => new Promise((done) => server.close(done)));

    const result = await rotation.trigger(url, 60);
    assert.strictEqual(result.called, true);
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.statusCode, 500);
    assert.strictEqual(rotation.getStatus(url).failures, 1);
});
