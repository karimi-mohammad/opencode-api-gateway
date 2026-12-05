'use strict';

const fs = require('fs');
const path = require('path');

const { DATA_DIR } = require('./config');

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const MAX_MAP_ENTRIES = 100;
const MAX_LENGTH = 128;

const DEFAULTS = {
    // Record request/response previews for the dashboard.
    logging: true,
    // Include request bodies and response text, not just metadata.
    captureBodies: true,
    // [{ from: 'claude-sonnet-5', to: 'mimo-v2.6-flash-free' }]
    modelMap: []
};

let state = null;

function clampString(value) {
    return String(value ?? '').trim().slice(0, MAX_LENGTH);
}

function normalizeMap(entries) {
    if (!Array.isArray(entries)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of entries) {
        const from = clampString(entry?.from);
        const to = clampString(entry?.to);
        if (!from || !to) continue;
        const key = from.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ from, to });
        if (out.length >= MAX_MAP_ENTRIES) break;
    }
    return out;
}

function load() {
    if (state) return state;
    try {
        const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
        state = {
            logging: parsed.logging !== false,
            captureBodies: parsed.captureBodies !== false,
            modelMap: normalizeMap(parsed.modelMap)
        };
    } catch {
        state = { ...DEFAULTS, modelMap: [] };
    }
    return state;
}

function persist() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${SETTINGS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(load(), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, SETTINGS_FILE);
}

function getSettings() {
    const current = load();
    return {
        logging: Boolean(current.logging),
        captureBodies: Boolean(current.captureBodies),
        modelMap: current.modelMap.map((entry) => ({ ...entry }))
    };
}

function updateSettings(patch = {}) {
    const current = load();
    if (typeof patch.logging === 'boolean') current.logging = patch.logging;
    if (typeof patch.captureBodies === 'boolean') current.captureBodies = patch.captureBodies;
    if (patch.modelMap !== undefined) current.modelMap = normalizeMap(patch.modelMap);
    persist();
    return getSettings();
}

function addModelMapping(from, to) {
    const source = clampString(from);
    const target = clampString(to);
    if (!source || !target) return { ok: false, error: 'Both model names are required' };

    const current = load();
    const key = source.toLowerCase();
    const existing = current.modelMap.findIndex((entry) => entry.from.toLowerCase() === key);
    if (existing >= 0) current.modelMap[existing] = { from: source, to: target };
    else {
        if (current.modelMap.length >= MAX_MAP_ENTRIES) {
            return { ok: false, error: `At most ${MAX_MAP_ENTRIES} mappings` };
        }
        current.modelMap.push({ from: source, to: target });
    }
    persist();
    return { ok: true, settings: getSettings() };
}

function removeModelMapping(from) {
    const source = clampString(from).toLowerCase();
    const current = load();
    const before = current.modelMap.length;
    current.modelMap = current.modelMap.filter((entry) => entry.from.toLowerCase() !== source);
    if (current.modelMap.length === before) return false;
    persist();
    return true;
}

/**
 * Resolve a caller model through the configured map. Exact matches win; a
 * trailing `*` matches by prefix (e.g. `claude-*`).
 */
function mapModel(requested) {
    const value = clampString(requested);
    if (!value) return null;
    const current = load();
    const lower = value.toLowerCase();

    for (const entry of current.modelMap) {
        if (entry.from.toLowerCase() === lower) return entry.to;
    }
    for (const entry of current.modelMap) {
        const from = entry.from;
        if (!from.endsWith('*')) continue;
        const prefix = from.slice(0, -1).toLowerCase();
        if (prefix && lower.startsWith(prefix)) return entry.to;
    }
    return null;
}

function isLoggingEnabled() {
    return load().logging;
}

function shouldCaptureBodies() {
    const current = load();
    return current.logging && current.captureBodies;
}

module.exports = {
    getSettings,
    updateSettings,
    addModelMapping,
    removeModelMapping,
    mapModel,
    isLoggingEnabled,
    shouldCaptureBodies,
    SETTINGS_FILE,
    DEFAULTS
};