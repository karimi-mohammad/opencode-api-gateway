'use strict';

/**
 * Build the payload embedded in the desktop exe (desktop/OpenCodeGateway).
 *
 * The desktop host is a self-contained .NET WinForms + WebView2 application.
 * At runtime it needs the gateway files (proxy.js, lib/, assets/fonts/,
 * package.json) and a Node.js runtime (node.exe). Both are packed into a
 * binary container at build/desktop/payload.bin and embedded as a resource:
 *
 *   magic     6 bytes  "OCGW1\0"
 *   hdrLen    uint32 LE
 *   header    hdrLen bytes UTF-8 JSON
 *             {"id":"<sha256 hex>","node":"node.exe",
 *              "files":{"rel/path":{"offset":N,"length":N,"size":N}}}
 *   blobs     each file gzip-compressed, offset relative to the blob area
 *
 * Usage:
 *   node scripts/build-desktop.js [--node <node.exe>] [--out <payload.bin>]
 *   node scripts/build-desktop.js --publish [--out-dir <dist/desktop>]
 *
 * `--node` defaults to process.execPath. `--publish` additionally runs
 * `dotnet publish` on desktop/OpenCodeGateway.csproj (Windows, .NET SDK 10).
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'build', 'desktop', 'payload.bin');
const DEFAULT_PUBLISH_DIR = path.join(ROOT, 'dist', 'desktop');
const MAGIC = Buffer.from('OCGW1\0', 'ascii');
const HEADER_PREFIX = 10;

// Files and directories that make up the gateway at runtime. Keep this list in
// sync with package.json `files`; tests/desktop.test.js checks the payload.
const RUNTIME_FILES = [
    'proxy.js',
    'package.json',
    'LICENSE',
    'desktop/Node-LICENSE.txt'
];
const RUNTIME_DIRS = ['lib', 'assets/fonts'];

// Never ship runtime state, developer config or tests in the payload.
const EXCLUDE = [
    /^\.env/,
    /^data($|\/)/,
    /^logs($|\/)/,
    /\.log$/,
    /^build($|\/)/,
    /^dist($|\/)/,
    /^\.git($|\/)/,
    /^tests($|\/)/,
    /^node_modules($|\/)/
];

// A real node.exe is tens of megabytes; anything tiny is a shim or wrapper.
const MIN_NODE_BYTES = 20 * 1024 * 1024;

function parseArgs(argv) {
    const args = {
        node: process.execPath,
        out: DEFAULT_OUT,
        publish: false,
        outDir: DEFAULT_PUBLISH_DIR
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--node' && argv[i + 1]) args.node = argv[++i];
        else if (arg === '--out' && argv[i + 1]) args.out = argv[++i];
        else if (arg === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
        else if (arg === '--publish') args.publish = true;
        else if (arg === '--help' || arg === '-h') {
            console.log('usage: node scripts/build-desktop.js [--node <node.exe>] [--out <payload.bin>] [--publish] [--out-dir <dir>]');
            process.exit(0);
        } else {
            throw new Error(`Unknown argument: ${arg}`);
        }
    }
    return args;
}

function collectFiles(dir, base, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(base, full).split(path.sep).join('/');
        if (EXCLUDE.some((pattern) => pattern.test(rel))) continue;
        if (entry.isDirectory()) collectFiles(full, base, out);
        else if (entry.isFile()) out.push({ rel, full });
    }
    return out;
}

function listRuntimeFiles() {
    const files = [];
    for (const rel of RUNTIME_FILES) {
        const full = path.join(ROOT, rel);
        if (!fs.existsSync(full)) throw new Error(`Missing runtime file: ${rel}`);
        files.push({ rel, full });
    }
    for (const rel of RUNTIME_DIRS) {
        const full = path.join(ROOT, rel);
        if (!fs.existsSync(full)) throw new Error(`Missing runtime directory: ${rel}`);
        collectFiles(full, ROOT, files);
    }
    const seen = new Set();
    for (const file of files) {
        if (EXCLUDE.some((pattern) => pattern.test(file.rel))) continue;
        if (seen.has(file.rel)) throw new Error(`Duplicate payload file: ${file.rel}`);
        seen.add(file.rel);
    }
    return files.filter((file) => !EXCLUDE.some((pattern) => pattern.test(file.rel)))
        .sort((a, b) => a.rel.localeCompare(b.rel));
}

function readNodeBinary(nodePath, minNodeBytes) {
    if (!fs.existsSync(nodePath)) {
        throw new Error(
            `Node binary not found: ${nodePath}\n` +
            'Pass --node <path-to-node.exe> (on Windows: "C:\\Program Files\\nodejs\\node.exe").'
        );
    }
    const stat = fs.statSync(nodePath);
    if (stat.size < minNodeBytes) {
        throw new Error(
            `Node binary looks too small to be a full runtime (${stat.size} bytes): ${nodePath}\n` +
            'On Windows use "C:\\Program Files\\nodejs\\node.exe"; on other platforms use the real node executable.'
        );
    }
    return fs.readFileSync(nodePath);
}

/** Collect every file that goes into the payload, with gzip-compressed bytes. */
function collectPayload({ nodePath = process.execPath, minNodeBytes = MIN_NODE_BYTES } = {}) {
    const files = listRuntimeFiles();
    const entries = [];
    for (const file of files) {
        const data = fs.readFileSync(file.full);
        entries.push({ rel: file.rel, size: data.length, gzip: zlib.gzipSync(data, { level: 9 }) });
    }
    const nodeName = path.basename(nodePath).toLowerCase().endsWith('.exe') ? 'node.exe' : 'node';
    const nodeBinary = readNodeBinary(nodePath, minNodeBytes);
    entries.push({ rel: nodeName, size: nodeBinary.length, gzip: zlib.gzipSync(nodeBinary, { level: 9 }) });

    const hash = crypto.createHash('sha256');
    for (const entry of entries) {
        hash.update(entry.rel);
        hash.update('\0');
        hash.update(entry.gzip);
    }
    return {
        id: hash.digest('hex').slice(0, 16),
        node: nodeName,
        entries
    };
}

/** Encode a collected payload into the binary container embedded in the exe. */
function encodePayload(manifest) {
    const headerFiles = {};
    let offset = 0;
    for (const entry of manifest.entries) {
        headerFiles[entry.rel] = { offset, length: entry.gzip.length, size: entry.size };
        offset += entry.gzip.length;
    }
    const header = Buffer.from(JSON.stringify({ id: manifest.id, node: manifest.node, files: headerFiles }), 'utf8');
    const prefix = Buffer.alloc(HEADER_PREFIX);
    MAGIC.copy(prefix, 0);
    prefix.writeUInt32LE(header.length, 6);
    const parts = [prefix, header];
    for (const entry of manifest.entries) parts.push(entry.gzip);
    return Buffer.concat(parts);
}

/** Read a container back (used by tests and for diagnostics). */
function parsePayload(buffer) {
    if (buffer.length < HEADER_PREFIX || !buffer.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('Not a desktop payload container');
    }
    const headerLen = buffer.readUInt32LE(6);
    const header = JSON.parse(buffer.subarray(HEADER_PREFIX, HEADER_PREFIX + headerLen).toString('utf8'));
    const blobsStart = HEADER_PREFIX + headerLen;
    return {
        id: header.id,
        node: header.node,
        files: Object.keys(header.files),
        read(rel) {
            const entry = header.files[rel];
            if (!entry) throw new Error(`No such payload file: ${rel}`);
            return zlib.gunzipSync(buffer.subarray(blobsStart + entry.offset, blobsStart + entry.offset + entry.length));
        }
    };
}

function buildPayload(options = {}) {
    const manifest = collectPayload(options);
    const buffer = encodePayload(manifest);
    return { payload: manifest, buffer };
}

function writePayload({ buffer }, outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, buffer);
    return outFile;
}

function publishDesktop(version, outDir) {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    const project = path.join(ROOT, 'desktop', 'OpenCodeGateway.csproj');
    const result = spawnSync('dotnet', [
        'publish', project,
        '-c', 'Release',
        '-o', outDir,
        `-p:Version=${version}`
    ], { stdio: 'inherit', cwd: ROOT });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`dotnet publish failed with exit code ${result.status}`);
    const exe = path.join(outDir, 'OpenCodeGateway.exe');
    if (!fs.existsSync(exe)) throw new Error(`dotnet publish did not produce ${exe}`);
    return exe;
}

if (require.main === module) {
    const args = parseArgs(process.argv.slice(2));
    const payload = buildPayload({ nodePath: args.node });
    const target = writePayload(payload, args.out);
    const sizeMb = (fs.statSync(target).size / 1024 / 1024).toFixed(1);
    console.log(`desktop payload: ${payload.payload.entries.length} files, id ${payload.payload.id}, ${target} (${sizeMb} MB)`);

    if (args.publish) {
        const version = require(path.join(ROOT, 'package.json')).version;
        const exe = publishDesktop(version, args.outDir);
        const exeMb = (fs.statSync(exe).size / 1024 / 1024).toFixed(1);
        console.log(`desktop exe: ${exe} (${exeMb} MB)`);
    }
}

module.exports = {
    collectPayload,
    encodePayload,
    parsePayload,
    buildPayload,
    writePayload,
    listRuntimeFiles,
    parseArgs,
    MIN_NODE_BYTES,
    RUNTIME_FILES,
    RUNTIME_DIRS,
    EXCLUDE
};
