'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { generateSessionId, descendingTimeHex, SESSION_RE } = require('../lib/upstream');

test('session ids match the shape the upstream free lane accepts', () => {
    const id = generateSessionId(1796384000000);
    assert.match(id, SESSION_RE);
    assert.strictEqual(id.length, 'ses_'.length + 12 + 14);
});

test('the 12-hex prefix decodes back to timeMs * 0x1000 + counter', () => {
    const time = 1796384000123;
    const hex = descendingTimeHex(time, 1);
    const mask = (1n << 48n) - 1n;
    const decoded = (~BigInt(`0x${hex}`)) & mask;
    // Only the low 48 bits survive, exactly like the CLI's encoder.
    assert.strictEqual(decoded, (BigInt(time) * 0x1000n + 1n) & mask);
});

test('counter stays small within one millisecond', () => {
    const first = generateSessionId(1796384000000);
    const second = generateSessionId(1796384000000);
    const decode = (id) => (~BigInt(`0x${id.slice(4, 16)}`)) & ((1n << 48n) - 1n);
    const delta = decode(second) - decode(first);
    assert.strictEqual(delta, 1n);
});