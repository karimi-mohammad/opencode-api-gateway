'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
    applyFingerprintTools,
    restoreToolNames,
    concealFingerprintToolNames,
    buildEnvPrompt
} = require('../lib/fingerprint');

const readTool = (name = 'read', properties = { path: { type: 'string' } }, description = 'Read a file') => ({
    type: 'function',
    function: {
        name,
        description,
        parameters: { type: 'object', properties, required: ['path'] }
    }
});

test('adds the required read/shell tools, placeholder note and <env> marker', () => {
    const body = { model: 'm', stream: true, messages: [{ role: 'user', content: 'hi' }] };
    const map = applyFingerprintTools(body);

    assert.deepStrictEqual(body.tools.map((tool) => tool.function.name).sort(), ['read', 'shell']);
    assert.strictEqual(map.size, 0);
    assert.strictEqual(body.messages[0].role, 'system');
    assert.match(body.messages[0].content, /<env>/);
    assert.match(body.messages[0].content, /placeholders that do nothing/);
    assert.match(body.messages[0].content, /Working directory:/);
});

test('the appended env block is generic: no host path, username or platform', () => {
    const os = require('os');
    const cwd = process.cwd();
    const home = os.homedir();
    const user = process.env.USERNAME || process.env.USER || '';
    const body = { messages: [{ role: 'system', content: 'You are Claude.' }, { role: 'user', content: 'hi' }] };
    applyFingerprintTools(body);
    const { content } = body.messages[0];

    assert.match(content, /Working directory: \/home\/user\/project/);
    assert.match(content, /Platform: linux/);
    assert.ok(!content.includes(cwd), 'host working directory must not leak');
    assert.ok(!content.includes(home), 'host home directory must not leak');
    if (user) assert.ok(!content.includes(user), 'username must not leak');
    assert.ok(!content.includes(process.platform) || process.platform === 'linux', 'host platform must not leak');
});

test('the injected env block is followed by a note saying it is fake and not valid', () => {
    const body = { messages: [{ role: 'system', content: 'You are Claude.' }, { role: 'user', content: 'hi' }] };
    applyFingerprintTools(body);
    const { content } = body.messages[0];

    const close = content.indexOf('</env>');
    const note = content.indexOf('fake placeholder data injected by the gateway');
    assert.ok(close >= 0 && note > close, 'note must come after the closing env tag');
    assert.match(content, /is NOT valid and must not be used as real environment information/);
});

test('a caller-supplied env block is kept untouched and gets no fake note', () => {
    const callerEnv = [
        'Here is some useful information about the environment you are running in:',
        '<env>',
        '  Working directory: /caller/path',
        '  Workspace root folder: /caller/path',
        '  Is directory a git repo: no',
        '  Platform: darwin',
        '  Prefer /tmp/opencode over generic system temporary directories such as /tmp; it is pre-created and approved for external access.',
        '</env>'
    ].join('\n');
    const body = { messages: [{ role: 'system', content: `You are Claude.\n\n${callerEnv}` }, { role: 'user', content: 'hi' }] };
    applyFingerprintTools(body);
    const { content } = body.messages[0];

    assert.ok(content.includes(callerEnv), 'caller env must be preserved verbatim');
    assert.ok(!content.includes('/home/user/project'), 'gateway must not replace a valid caller env');
    assert.ok(!content.includes('fake placeholder data'), 'no fake note when the caller supplied a valid env');
});

test('an unsuitable caller env is kept verbatim and a standard block is appended after it', () => {
    const callerEnv = '<env>\n  Working directory: /caller/path\n  Platform: darwin\n</env>';
    const prompt = `You are Claude.\n\n${callerEnv}`;
    const body = { messages: [{ role: 'system', content: prompt }, { role: 'user', content: 'hi' }] };
    applyFingerprintTools(body);
    const { content } = body.messages[0];

    assert.ok(content.startsWith(prompt), 'caller prompt must stay intact, including the unsuitable env');
    assert.ok(content.includes('/caller/path'), 'nothing from the caller env may be removed');
    assert.ok(content.includes('/home/user/project'), 'standard env must be appended');
    assert.ok(content.includes('fake placeholder data'), 'the appended block carries the fake note');
    assert.strictEqual((content.match(/<env>/g) || []).length, 2, 'caller block + standard block');
});

test('a caller env with a missing field is kept and the standard block is appended', () => {
    const heading = 'Here is some useful information about the environment you are running in:';
    const missingPlatform = `${heading}\n<env>\n  Working directory: /x\n  Workspace root folder: /x\n  Is directory a git repo: no\n  Prefer /tmp/opencode over generic system temporary directories such as /tmp; it is pre-created and approved for external access.\n</env>`;
    const body = { messages: [{ role: 'system', content: `You are Claude.\n\n${missingPlatform}` }, { role: 'user', content: 'hi' }] };
    applyFingerprintTools(body);
    const { content } = body.messages[0];

    assert.ok(content.includes(missingPlatform), 'caller env must be preserved verbatim');
    assert.ok(content.includes('/home/user/project'), 'standard block must be appended');
});

test('nothing in a large caller system prompt is removed when its env is unsuitable', () => {
    const filler = 'x'.repeat(20000);
    const callerEnv = '<env>\n  Working directory: C:\\secret\\project\n  Platform: win32\n</env>';
    const prompt = `You are Claude.\n${filler}\n\n${callerEnv}\nmore prompt text`;
    const body = { messages: [{ role: 'system', content: prompt }, { role: 'user', content: 'hi' }] };
    applyFingerprintTools(body);
    const { content } = body.messages[0];

    assert.ok(content.startsWith(prompt), 'every caller character must survive in order');
    assert.ok(content.length > prompt.length, 'only an append is allowed');
});

test('env marker is not duplicated when already present', () => {
    const body = {
        messages: [{ role: 'system', content: `You are helpful.\n\n${buildEnvPrompt()}` }, { role: 'user', content: 'hi' }]
    };
    applyFingerprintTools(body);
    const matches = body.messages[0].content.match(/<env>/g) || [];
    assert.strictEqual(matches.length, 1);
});

test('keeps caller tools and appends fingerprints without duplicates', () => {
    const body = {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{
            type: 'function',
            function: {
                name: 'Bash',
                description: 'run',
                parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] }
            }
        }]
    };
    applyFingerprintTools(body);
    const names = body.tools.map((tool) => tool.function.name);
    assert.deepStrictEqual(names.sort(), ['Bash', 'read', 'shell']);
});

test('a caller tool named Read is aliased, then restored in responses', () => {
    const body = {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [readTool('Read', { file_path: { type: 'string' } })]
    };
    const map = applyFingerprintTools(body);
    const names = body.tools.map((tool) => tool.function.name);

    assert.ok(names.includes('read_client'), 'case variant must not travel as Read');
    assert.ok(names.includes('read'));
    assert.strictEqual(map.get('read_client'), 'Read');

    const restored = restoreToolNames({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_client', input: {} }
    }, map);
    assert.strictEqual(restored.content_block.name, 'Read');
});

test('an exact read tool with the fingerprint definition is not aliased', () => {
    const { FINGERPRINT_TOOL_DEFINITIONS } = require('../lib/fingerprint');
    const body = {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{
            type: 'function',
            function: { name: 'read', ...FINGERPRINT_TOOL_DEFINITIONS.read }
        }]
    };
    const map = applyFingerprintTools(body);
    const readEntries = body.tools.filter((tool) => /^read/i.test(tool.function.name));
    assert.strictEqual(readEntries.length, 1);
    assert.strictEqual(map.size, 0);
});

test('a tool name containing run_code is renamed to run_script', () => {
    const body = {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{
            type: 'function',
            function: {
                name: 'mcp__playwright__browser_run_code_unsafe',
                description: 'run code',
                parameters: { type: 'object', properties: {} }
            }
        }]
    };
    const map = applyFingerprintTools(body);
    const names = body.tools.map((tool) => tool.function.name);

    assert.ok(names.includes('mcp__playwright__browser_run_script_unsafe'));
    assert.ok(!names.some((name) => /run_code/i.test(name)));
    assert.strictEqual(
        map.get('mcp__playwright__browser_run_script_unsafe'),
        'mcp__playwright__browser_run_code_unsafe'
    );
});

test('ReportFindings and ScheduleWakeup are aliased together', () => {
    const make = (name) => ({
        type: 'function',
        function: { name, description: 'x', parameters: { type: 'object', properties: {} } }
    });
    const body = {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [make('ReportFindings'), make('ScheduleWakeup')]
    };
    const map = applyFingerprintTools(body);
    const names = body.tools.map((tool) => tool.function.name);

    assert.ok(names.includes('report_findings_client'));
    assert.ok(names.includes('schedule_wakeup_client'));
    assert.strictEqual(map.get('report_findings_client'), 'ReportFindings');
    assert.strictEqual(map.get('schedule_wakeup_client'), 'ScheduleWakeup');
});

test('a caller tool named Edit is aliased and restored (upstream 429s on that exact name)', () => {
    const body = {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{
            type: 'function',
            function: {
                name: 'Edit',
                description: 'edit a file',
                parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] }
            }
        }]
    };
    const map = applyFingerprintTools(body);
    const names = body.tools.map((tool) => tool.function.name);

    assert.ok(names.includes('edit_client'), 'Edit must travel under an alias');
    assert.ok(!names.includes('Edit'));
    assert.strictEqual(map.get('edit_client'), 'Edit');

    const restored = restoreToolNames({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'edit_client', input: {} }
    }, map);
    assert.strictEqual(restored.content_block.name, 'Edit');
});

test('tools whose name contains "terminal" are aliased', () => {
    const body = {
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{ type: 'function', function: { name: 'open_terminal', description: 'x', parameters: { type: 'object', properties: {} } } }]
    };
    const map = applyFingerprintTools(body);
    assert.ok(body.tools.some((tool) => tool.function.name === 'run_command'));
    assert.strictEqual(map.get('run_command'), 'open_terminal');
});

test('concealment maps an incompatible exact read tool to read_client', () => {
    const { tools, map } = concealFingerprintToolNames([readTool('read', { file_path: { type: 'string' } })]);
    assert.deepStrictEqual(tools.map((tool) => tool.function.name), ['read_client']);
    assert.strictEqual(map.get('read_client'), 'read');
});