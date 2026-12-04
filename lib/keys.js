'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { DATA_DIR } = require('./config');

const KEYS_FILE = path.join(DATA_DIR, 'keys.json');
const KEY_PREFIX = 'sk-ccop-';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const TOUCH_WRITE_INTERVAL_MS = 2000;

let state = null;
let lastTouchWrite = 0;

function randomBase62(length) {
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) out += BASE62[bytes[i] % 62];
    return out;
}

function hashKey(value) {
    return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function loadState() {
    if (state) return state;
    try {
        const parsed = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8'));
        state = { version: 1, keys: Array.isArray(parsed.keys) ? parsed.keys : [] };
    } catch {
        state = { version: 1, keys: [] };
    }
    return state;
}

function persist() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${KEYS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(loadState(), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, KEYS_FILE);
}

function publicRecord(record) {
    return {
        id: record.id,
        name: record.name,
        prefix: record.prefix,
        createdAt: record.createdAt,
        lastUsedAt: record.lastUsedAt || null,
        requestCount: record.requestCount || 0
    };
}

function listKeys() {
    return loadState().keys.map(publicRecord);
}

function keyCount() {
    return loadState().keys.length;
}

function isAuthRequired() {
    return keyCount() > 0;
}

/**
 * Create a key. The plaintext is returned exactly once; only its SHA-256 digest
 * is stored on disk.
 */
function createKey(name) {
    const secret = `${KEY_PREFIX}${randomBase62(32)}`;
    const record = {
        id: crypto.randomUUID(),
        name: String(name || '').trim().slice(0, 64) || 'default',
        prefix: `${secret.slice(0, KEY_PREFIX.length + 6)}...`,
        hash: hashKey(secret),
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        requestCount: 0
    };
    loadState().keys.push(record);
    persist();
    return { key: secret, record: publicRecord(record) };
}

function removeKey(id) {
    const current = loadState();
    const before = current.keys.length;
    current.keys = current.keys.filter((record) => record.id !== id);
    if (current.keys.length === before) return false;
    persist();
    return true;
}

/** Constant-time digest comparison against every stored key. */
function verifyKey(presented) {
    const value = typeof presented === 'string' ? presented.trim() : '';
    if (!value) return null;

    const digest = Buffer.from(hashKey(value), 'hex');
    for (const record of loadState().keys) {
        const expected = Buffer.from(record.hash, 'hex');
        if (expected.length === digest.length && crypto.timingSafeEqual(expected, digest)) {
            return record;
        }
    }
    return null;
}

function touchKey(record) {
    if (!record) return;
    record.requestCount = (record.requestCount || 0) + 1;
    record.lastUsedAt = new Date().toISOString();
    const now = Date.now();
    if (now - lastTouchWrite >= TOUCH_WRITE_INTERVAL_MS) {
        lastTouchWrite = now;
        try {
            persist();
        } catch {
            // Usage accounting must never break a request.
        }
    }
}

function extractPresentedKey(headers = {}) {
    const authorization = headers.authorization || headers.Authorization;
    if (typeof authorization === 'string') {
        const match = authorization.match(/^Bearer\s+(.+)$/i);
        if (match) return match[1].trim();
    }
    const apiKey = headers['x-api-key'];
    if (typeof apiKey === 'string' && apiKey.trim()) return apiKey.trim();
    return '';
}

module.exports = {
    createKey,
    listKeys,
    removeKey,
    verifyKey,
    touchKey,
    isAuthRequired,
    keyCount,
    extractPresentedKey,
    hashKey,
    KEYS_FILE
};