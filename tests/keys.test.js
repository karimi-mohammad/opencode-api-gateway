'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Point the key store at a throwaway directory before config is loaded.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccop-keys-'));
process.env.CCOP_DATA_DIR = dataDir;

const keys = require('../lib/keys');

test('creating a key returns the plaintext once and stores only a digest', () => {
    const { key, record } = keys.createKey('claude-code');

    assert.match(key, /^sk-ccop-[0-9A-Za-z]{32}$/);
    assert.strictEqual(record.name, 'claude-code');
    assert.ok(record.prefix.startsWith('sk-ccop-'));
    assert.ok(!record.prefix.includes(key.slice(10)));

    const onDisk = fs.readFileSync(keys.KEYS_FILE, 'utf8');
    assert.ok(!onDisk.includes(key), 'plaintext key must never be written');
    assert.ok(onDisk.includes(keys.hashKey(key)));
});

test('verification accepts the key and rejects everything else', () => {
    const { key } = keys.createKey('verify');
    assert.ok(keys.verifyKey(key));
    assert.strictEqual(keys.verifyKey('sk-ccop-nope'), null);
    assert.strictEqual(keys.verifyKey(''), null);
});

test('auth becomes required as soon as one key exists', () => {
    assert.strictEqual(keys.isAuthRequired(), true);
    assert.ok(keys.keyCount() >= 2);
});

test('keys are read from the Authorization or x-api-key headers', () => {
    assert.strictEqual(keys.extractPresentedKey({ authorization: 'Bearer abc' }), 'abc');
    assert.strictEqual(keys.extractPresentedKey({ authorization: 'bearer  spaced  ' }), 'spaced');
    assert.strictEqual(keys.extractPresentedKey({ 'x-api-key': 'xyz' }), 'xyz');
    assert.strictEqual(keys.extractPresentedKey({}), '');
});

test('usage counters advance without exposing the secret', () => {
    const { key, record } = keys.createKey('usage');
    const matched = keys.verifyKey(key);
    keys.touchKey(matched);
    const listed = keys.listKeys().find((entry) => entry.id === record.id);
    assert.strictEqual(listed.requestCount, 1);
    assert.ok(listed.lastUsedAt);
    assert.ok(!('hash' in listed));
});

test('revoking a key invalidates it and clears the auth requirement when empty', () => {
    for (const entry of keys.listKeys()) keys.removeKey(entry.id);
    assert.strictEqual(keys.isAuthRequired(), false);
    assert.deepStrictEqual(keys.listKeys(), []);
});