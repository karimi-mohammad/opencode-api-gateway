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
    assert.strictEqual(current.consoleLogging, true);
    assert.deepStrictEqual(current.modelMap, []);
    assert.strictEqual(current.rotationHook.url, '');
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

test('console logging can be toggled without affecting file logging', () => {
    settings.updateSettings({ consoleLogging: false });
    assert.strictEqual(settings.isConsoleLoggingEnabled(), false);
    assert.strictEqual(settings.isLoggingEnabled(), true);

    settings.updateSettings({ consoleLogging: true });
    assert.strictEqual(settings.isConsoleLoggingEnabled(), true);
});

test('a rotation hook takes an absolute http(s) URL and clamps the cooldown', () => {
    const saved = settings.updateSettings({
        rotationHook: { url: 'http://127.0.0.1:8080/rotate', cooldownSeconds: 30 }
    });
    assert.strictEqual(saved.rotationHook.url, 'http://127.0.0.1:8080/rotate');
    assert.strictEqual(saved.rotationHook.cooldownSeconds, 30);

    const clamped = settings.updateSettings({ rotationHook: { url: '', cooldownSeconds: 0 } });
    assert.strictEqual(clamped.rotationHook.cooldownSeconds, 5);
});

test('an invalid rotation hook is rejected and does not replace the stored one', () => {
    const rejected = settings.updateSettings({ rotationHook: { url: '127.0.0.1:8080/rotate' } });
    assert.strictEqual(rejected.ok, false);
    assert.match(rejected.error, /URL/);

    const still = settings.updateSettings({ rotationHook: { url: 'http://127.0.0.1:8080/rotate' } });
    assert.strictEqual(still.rotationHook.url, 'http://127.0.0.1:8080/rotate');
});

test('settings survive a reload from disk', () => {
    const file = settings.SETTINGS_FILE;
    assert.ok(fs.existsSync(file));
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(raw.logging, true);
    assert.ok(Array.isArray(raw.modelMap));
});