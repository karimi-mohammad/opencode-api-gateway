'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Isolate the settings store before config is loaded.
process.env.CCOP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ccop-settings-'));

const settings = require('../lib/settings');

test('defaults keep logging on with no mappings', () => {
    const current = settings.getSettings();
    assert.strictEqual(current.logging, true);
    assert.strictEqual(current.captureBodies, true);
    assert.deepStrictEqual(current.modelMap, []);
});

test('an exact mapping wins over the default model', () => {
    const added = settings.addModelMapping('claude-sonnet-5', 'mimo-v2.6-flash-free');
    assert.strictEqual(added.ok, true);
    assert.strictEqual(settings.mapModel('claude-sonnet-5'), 'mimo-v2.6-flash-free');
    assert.strictEqual(settings.mapModel('CLAUDE-SONNET-5'), 'mimo-v2.6-flash-free');
    assert.strictEqual(settings.mapModel('claude-opus-5'), null);
});

test('a trailing star maps by prefix and exact matches are checked first', () => {
    settings.addModelMapping('claude-*', 'big-pickle');
    settings.addModelMapping('claude-opus-5', 'deepseek-v4.1-flash-free');

    assert.strictEqual(settings.mapModel('claude-opus-5'), 'deepseek-v4.1-flash-free');
    assert.strictEqual(settings.mapModel('claude-haiku-5-5'), 'big-pickle');
    assert.strictEqual(settings.mapModel('gpt-5'), null);
});

test('re-adding the same source replaces its target', () => {
    settings.addModelMapping('claude-*', 'mimo-v2.6-flash-free');
    const current = settings.getSettings();
    const wildcard = current.modelMap.filter((entry) => entry.from === 'claude-*');
    assert.strictEqual(wildcard.length, 1);
    assert.strictEqual(wildcard[0].to, 'mimo-v2.6-flash-free');
});

test('logging can be turned off, which also stops body capture', () => {
    settings.updateSettings({ logging: false });
    assert.strictEqual(settings.isLoggingEnabled(), false);
    assert.strictEqual(settings.shouldCaptureBodies(), false);

    settings.updateSettings({ logging: true, captureBodies: false });
    assert.strictEqual(settings.isLoggingEnabled(), true);
    assert.strictEqual(settings.shouldCaptureBodies(), false);
});

test('mappings can be removed and invalid input is rejected', () => {
    assert.strictEqual(settings.removeModelMapping('claude-*'), true);
    assert.strictEqual(settings.mapModel('claude-haiku-5-5'), null);

    const rejected = settings.addModelMapping('', 'mimo-v2.6-flash-free');
    assert.strictEqual(rejected.ok, false);
});

test('settings survive a reload from disk', () => {
    const file = settings.SETTINGS_FILE;
    assert.ok(fs.existsSync(file));
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(raw.logging, true);
    assert.ok(Array.isArray(raw.modelMap));
});