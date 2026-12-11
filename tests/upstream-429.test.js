'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');

process.env.CCOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ccop-429-'));
process.env.CCOP_PROXY_URL = 'none';
// No retry backoff in tests: every 429 is answered immediately.
process.env.CCOP_OVERLOAD_ATTEMPTS = '0';

const { callUpstream } = require('../lib/upstream');

// Replace https.request with a fake that answers a fixed sequence of statuses.
// upstream.js holds the same `https` module object, so this reaches it too.
function stubHttps(statuses, body = '{"error":{"message":"overloaded"}}') {
    const original = https.request;
    let index = 0;
    https.request = (options, onResponse) => {
        const request = new EventEmitter();
        request.setTimeout = () => {};
        request.write = () => true;
        request.end = () => {
            const statusCode = statuses[Math.min(index, statuses.length - 1)];
            index++;
            const response = new EventEmitter();
            response.statusCode = statusCode;
            response.headers = { 'content-type': 'application/json' };
            response.destroy = () => {};
            onResponse(response);
            setImmediate(() => {
                response.emit('data', Buffer.from(body));
                response.emit('end');
            });
        };
        request.destroy = () => {};
        return request;
    };
    return { restore: () => { https.request = original; }, calls: () => index };
}

test('a 429 response notifies the listener on every attempt', async (t) => {
    const stub = stubHttps([429]);
    t.after(stub.restore);

    const seen = [];
    const result = await callUpstream({
        body: '{}',
        on429: (info) => seen.push(info)
    });

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.statusCode, 429);
    assert.deepStrictEqual(seen.map((item) => item.statusCode), [429]);
    assert.strictEqual(seen[0].overloaded, true);
    assert.strictEqual(seen[0].attempt, 1);
});

test('a successful response never calls the listener', async (t) => {
    const stub = stubHttps([200], '{"ok":true}');
    t.after(stub.restore);

    let called = false;
    const result = await callUpstream({ body: '{}', on429: () => { called = true; } });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(called, false);
});

test('a throwing listener cannot break the upstream call', async (t) => {
    const stub = stubHttps([429]);
    t.after(stub.restore);

    const result = await callUpstream({
        body: '{}',
        on429: () => { throw new Error('listener boom'); }
    });

    assert.strictEqual(result.statusCode, 429);
});
