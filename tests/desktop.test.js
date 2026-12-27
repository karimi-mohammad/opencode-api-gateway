'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const {
    collectPayload,
    encodePayload,
    parsePayload,
    buildPayload,
    listRuntimeFiles,
    parseArgs,
    RUNTIME_FILES,
    RUNTIME_DIRS
} = require('../scripts/build-desktop.js');

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

function tempDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A stand-in for node.exe: the builder only checks size and copies bytes. */
function fakeNode(dir, size = 4096, name = 'fake-node.exe') {
    const file = path.join(dir, name);
    fs.writeFileSync(file, crypto.randomBytes(size));
    return file;
}

test('runtime file list ships the gateway and never runtime state', () => {
    const rels = listRuntimeFiles().map((file) => file.rel);
    for (const expected of [...RUNTIME_FILES, 'lib/config.js', 'lib/ui.js', 'lib/usage.js',
        'assets/fonts/Vazirmatn-Regular.woff2', 'assets/fonts/OFL.txt']) {
        assert.ok(rels.includes(expected), `payload is missing ${expected}`);
    }
    for (const rel of rels) {
        assert.ok(!/^\.env/.test(rel), `payload must not include ${rel}`);
        assert.ok(!/^(data|logs|tests|node_modules|build|dist|\.git)(\/|$)/.test(rel), `payload must not include ${rel}`);
        assert.ok(!/\.log$/.test(rel), `payload must not include ${rel}`);
    }
});

test('payload round-trips every file and the node binary byte-for-byte', () => {
    const dir = tempDir('ccop-payload-');
    const nodeFile = fakeNode(path.join(dir));
    const { payload, buffer } = buildPayload({ nodePath: nodeFile, minNodeBytes: 1 });

    assert.match(payload.id, /^[0-9a-f]{16}$/);
    assert.strictEqual(payload.node, 'node.exe');
    assert.strictEqual(buffer.subarray(0, 6).toString('ascii'), 'OCGW1\0');

    const parsed = parsePayload(buffer);
    assert.strictEqual(parsed.id, payload.id);
    assert.strictEqual(parsed.node, 'node.exe');
    assert.strictEqual(parsed.files.length, payload.entries.length);
    assert.ok(parsed.files.includes('node.exe'));
    assert.ok(parsed.files.includes('proxy.js'));

    assert.deepStrictEqual(parsed.read('node.exe'), fs.readFileSync(nodeFile));
    for (const rel of ['proxy.js', 'package.json', 'lib/config.js', 'lib/ui.js', 'assets/fonts/OFL.txt']) {
        assert.strictEqual(sha256(parsed.read(rel)), sha256(fs.readFileSync(path.join(ROOT, rel))), rel);
    }
    assert.throws(() => parsed.read('does-not-exist'), /No such payload file/);
});

test('payload id changes when the node binary changes', () => {
    const dir = tempDir('ccop-payload-id-');
    const first = collectPayload({ nodePath: fakeNode(dir, 4096, 'a.exe'), minNodeBytes: 1 });
    const second = collectPayload({ nodePath: fakeNode(dir, 4096, 'b.exe'), minNodeBytes: 1 });
    assert.notStrictEqual(first.id, second.id);
});

test('payload container rejects foreign or truncated input', () => {
    assert.throws(() => parsePayload(Buffer.from('not a payload at all')), /Not a desktop payload/);
    const dir = tempDir('ccop-payload-bad-');
    const good = encodePayload(collectPayload({ nodePath: fakeNode(dir), minNodeBytes: 1 }));
    assert.throws(() => parsePayload(good.subarray(0, 8)), /Not a desktop payload/);
});

test('node binary must exist and look like a full runtime', () => {
    const dir = tempDir('ccop-payload-node-');
    assert.throws(
        () => collectPayload({ nodePath: path.join(dir, 'missing.exe'), minNodeBytes: 1 }),
        /Node binary not found/
    );
    const tiny = fakeNode(dir, 16, 'tiny.exe');
    assert.throws(() => collectPayload({ nodePath: tiny }), /too small/);
});

test('parseArgs reads the documented flags and rejects unknown ones', () => {
    const defaults = parseArgs([]);
    assert.strictEqual(defaults.publish, false);
    assert.ok(defaults.out.endsWith(path.join('build', 'desktop', 'payload.bin')));
    assert.ok(defaults.outDir.endsWith(path.join('dist', 'desktop')));

    const parsed = parseArgs(['--node', 'C:/node/node.exe', '--out', 'x.bin', '--publish', '--out-dir', 'out']);
    assert.strictEqual(parsed.node, 'C:/node/node.exe');
    assert.strictEqual(parsed.out, 'x.bin');
    assert.strictEqual(parsed.publish, true);
    assert.strictEqual(parsed.outDir, 'out');

    assert.throws(() => parseArgs(['--bogus']), /Unknown argument/);
});

// ---------------------------------------------------------------------------
// Desktop host hooks: POST /api/shutdown, CCOP_LOG_DIR and CCOP_CONSOLE_LOG.
// Each case runs the proxy in a child process so process.exit(0) never takes
// the test runner down.
// ---------------------------------------------------------------------------

function runGatewayChild(env) {
    const script = `
        const { createServer } = require(${JSON.stringify(path.join(ROOT, 'proxy.js'))});
        const usage = require(${JSON.stringify(path.join(ROOT, 'lib', 'usage.js'))});
        const server = createServer();
        server.listen(0, '127.0.0.1', () => {
            usage.record({ keyId: 'k1', model: 'm1', usage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, cacheReadOutputTokens: 0 } });
            process.stdout.write('LISTENING ' + server.address().port + '\\n');
        });
    `;
    const child = spawn(process.execPath, ['-e', script], {
        cwd: ROOT,
        env: {
            SystemRoot: process.env.SystemRoot,
            PATH: process.env.PATH,
            CCOP_ENV_FILE: path.join(env.dataDir, 'missing.env'),
            CCOP_DATA_DIR: env.dataDir,
            CCOP_PROXY_URL: 'http://127.0.0.1:1',
            // Always isolate the log file: the default lives next to the repo.
            CCOP_LOG_DIR: env.logDir || path.join(env.dataDir, 'logs'),
            ...(env.token ? { CCOP_SHUTDOWN_TOKEN: env.token } : {}),
            ...(env.consoleLog !== undefined ? { CCOP_CONSOLE_LOG: env.consoleLog } : {})
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`gateway did not start: ${stderr}`)), 10000);
        child.stdout.on('data', (chunk) => {
            stdout += chunk;
            const match = /LISTENING (\d+)/.exec(stdout);
            if (match) {
                clearTimeout(timer);
                resolve(Number(match[1]));
            }
        });
        child.on('exit', (code) => {
            clearTimeout(timer);
            reject(new Error(`gateway exited early (${code}): ${stderr}`));
        });
    });
    const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
    return { child, ready, exited, output: () => stdout };
}

function post(port, urlPath, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: urlPath,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': 2, ...headers }
        }, (res) => {
            let text = '';
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body: text }));
        });
        req.on('error', reject);
        req.end('{}');
    });
}

function get(port, urlPath) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
            let text = '';
            res.on('data', (chunk) => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body: text }));
        }).on('error', reject);
    });
}

test('shutdown endpoint does not exist unless CCOP_SHUTDOWN_TOKEN is set', async (t) => {
    const dataDir = tempDir('ccop-shutdown-off-');
    const child = runGatewayChild({ dataDir });
    t.after(() => { if (child.child.exitCode === null) child.child.kill(); });
    const port = await child.ready;

    const res = await post(port, '/api/shutdown');
    assert.strictEqual(res.status, 404);
    assert.strictEqual(child.child.exitCode, null);
    await post(port, '/api/shutdown', { 'X-Shutdown-Token': 'anything' }).then((again) => {
        assert.strictEqual(again.status, 404);
    });
});

test('shutdown rejects a wrong or differently-sized token and exits cleanly on the right one', async (t) => {
    const dataDir = tempDir('ccop-shutdown-on-');
    const logDir = path.join(dataDir, 'custom-logs');
    const token = 'a'.repeat(48);
    const child = runGatewayChild({ dataDir, logDir, token, consoleLog: '0' });
    t.after(() => { if (child.child.exitCode === null) child.child.kill(); });
    const port = await child.ready;

    // A logged request proves the log file honours CCOP_LOG_DIR and that
    // CCOP_CONSOLE_LOG=0 keeps the line off stdout.
    const missing = await get(port, '/api/definitely-not-a-route');
    assert.strictEqual(missing.status, 404);
    // appendFile is async; give the log lines a moment to reach disk.
    await new Promise((resolve) => setTimeout(resolve, 150));

    assert.strictEqual((await post(port, '/api/shutdown')).status, 403);
    assert.strictEqual((await post(port, '/api/shutdown', { 'X-Shutdown-Token': 'a'.repeat(47) })).status, 403);
    assert.strictEqual((await post(port, '/api/shutdown', { 'X-Shutdown-Token': 'b'.repeat(48) })).status, 403);
    assert.strictEqual((await get(port, '/health')).status, 200);

    // The usage ledger persists on a 500 ms timer; exiting immediately after
    // the shutdown call proves the handler flushes it first.
    const accepted = await post(port, '/api/shutdown', { 'X-Shutdown-Token': token });
    assert.strictEqual(accepted.status, 200);
    assert.strictEqual(JSON.parse(accepted.body).ok, true);

    const code = await child.exited;
    assert.strictEqual(code, 0);

    const usage = JSON.parse(fs.readFileSync(path.join(dataDir, 'usage.json'), 'utf8'));
    assert.strictEqual(usage.events.length, 1);
    assert.strictEqual(usage.events[0].inputTokens, 5);

    const logFile = path.join(logDir, 'proxy.log');
    assert.ok(fs.existsSync(logFile), 'log file should be written under CCOP_LOG_DIR');
    const lines = fs.readFileSync(logFile, 'utf8');
    assert.match(lines, /"event":"not_found"/);
    // The shutdown line is written synchronously right before process.exit(0).
    assert.match(lines, /"event":"shutdown_requested"/);
    assert.ok(!child.output().includes('"event":"not_found"'), 'CCOP_CONSOLE_LOG=0 must silence console echo');
});

test('console echo stays on when CCOP_CONSOLE_LOG is not set', async (t) => {
    const dataDir = tempDir('ccop-console-on-');
    const token = 'c'.repeat(48);
    const child = runGatewayChild({ dataDir, token });
    t.after(() => { if (child.child.exitCode === null) child.child.kill(); });
    const port = await child.ready;

    await get(port, '/api/definitely-not-a-route');
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.strictEqual((await post(port, '/api/shutdown', { 'X-Shutdown-Token': token })).status, 200);
    await child.exited;

    assert.ok(child.output().includes('"event":"not_found"'));
    const logFile = path.join(dataDir, 'logs', 'proxy.log');
    assert.match(fs.readFileSync(logFile, 'utf8'), /"event":"not_found"/);
});
