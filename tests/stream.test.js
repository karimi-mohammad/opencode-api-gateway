'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
    AnthropicStreamWriter,
    aggregateStream,
    buildAnthropicMessage,
    mapStopReason
} = require('../lib/stream');

class FakeRes {
    constructor() {
        this.chunks = [];
        this.writableEnded = false;
    }
    write(value) { this.chunks.push(String(value)); return true; }
    end() { this.writableEnded = true; }
    get text() { return this.chunks.join(''); }
}

function events(text) {
    return [...text.matchAll(/^event: (\w+)\ndata: (.+)$/gm)].map((match) => [match[1], JSON.parse(match[2])]);
}

const chunk = (payload) => Buffer.from(`data: ${JSON.stringify(payload)}\n\n`);

function run(chunks, options = {}) {
    const res = new FakeRes();
    const writer = new AnthropicStreamWriter(res, {
        requestId: 'msg_test',
        model: 'mimo-v2.6-flash-free',
        inputTokens: 12,
        ...options
    });
    writer.start();
    for (const part of chunks) writer.handleChunk(part);
    if (!writer.finished) writer.finish();
    return { res, writer, parsed: events(res.text) };
}

test('two parallel tool calls produce two content blocks with their own arguments', () => {
    const { parsed, writer } = run([
        chunk({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_A', function: { name: 'Read', arguments: '{"file' } }] } }] }),
        chunk({ choices: [{ delta: { tool_calls: [
            { index: 0, function: { arguments: 'Path":"a"}' } },
            { index: 1, id: 'call_B', function: { name: 'Bash', arguments: '{"command"' } }
        ] } }] }),
        chunk({ choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: ':"ls"}' } }] } }] }),
        chunk({ choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 12, completion_tokens: 9 } }),
        Buffer.from('data: [DONE]\n\n')
    ]);

    const starts = parsed.filter(([name]) => name === 'content_block_start').map(([, data]) => data);
    assert.strictEqual(starts.length, 2);
    assert.deepStrictEqual(starts.map((start) => start.content_block.name), ['Read', 'Bash']);
    assert.deepStrictEqual(starts.map((start) => start.index), [0, 1]);

    const deltas = parsed.filter(([name]) => name === 'content_block_delta').map(([, data]) => data);
    const byIndex = new Map();
    for (const delta of deltas) byIndex.set(delta.index, (byIndex.get(delta.index) || '') + delta.delta.partial_json);
    assert.strictEqual(byIndex.get(0), '{"filePath":"a"}');
    assert.strictEqual(byIndex.get(1), '{"command":"ls"}');

    const done = parsed.find(([name]) => name === 'message_delta')[1];
    assert.strictEqual(done.delta.stop_reason, 'tool_use');
    assert.strictEqual(done.usage.output_tokens, 9);
    assert.strictEqual(parsed.at(-1)[0], 'message_stop');
    assert.ok(writer.res.writableEnded);
});

test('text after a tool call opens a new block instead of reusing the tool block', () => {
    const { parsed } = run([
        chunk({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_A', function: { name: 'Bash', arguments: '{}' } }] } }] }),
        chunk({ choices: [{ delta: { content: 'after' } }] }),
        Buffer.from('data: [DONE]\n\n')
    ]);
    const starts = parsed.filter(([name]) => name === 'content_block_start').map(([, data]) => data);
    assert.deepStrictEqual(starts.map((start) => start.content_block.type), ['tool_use', 'text']);
    assert.deepStrictEqual(starts.map((start) => start.index), [0, 1]);
});

test('multi-byte UTF-8 split across chunks is not corrupted', () => {
    const full = Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content: 'سلام' } }] })}\n\n`);
    const cut = full.indexOf(Buffer.from('س')) + 1;
    const { parsed } = run([full.subarray(0, cut), full.subarray(cut), Buffer.from('data: [DONE]\n\n')]);
    const delta = parsed.find(([name]) => name === 'content_block_delta')[1];
    assert.strictEqual(delta.delta.text, 'سلام');
});

test('tool names sent under an alias are restored for the client', () => {
    const { parsed } = run([
        chunk({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_A', function: { name: 'read_client', arguments: '{}' } }] } }] }),
        Buffer.from('data: [DONE]\n\n')
    ], { toolNameMap: new Map([['read_client', 'Read']]) });
    const start = parsed.find(([name]) => name === 'content_block_start')[1];
    assert.strictEqual(start.content_block.name, 'Read');
});

test('an empty stream still produces one text block', () => {
    const { parsed } = run([Buffer.from('data: [DONE]\n\n')]);
    const starts = parsed.filter(([name]) => name === 'content_block_start');
    assert.strictEqual(starts.length, 1);
    assert.strictEqual(starts[0][1].content_block.type, 'text');
    assert.strictEqual(parsed.find(([name]) => name === 'message_delta')[1].delta.stop_reason, 'end_turn');
});

test('aggregateStream rebuilds text, tool calls and usage', () => {
    const text = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'hello ' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'world' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_A', function: { name: 'Read', arguments: '{"path"' } }] } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':"a"}' } }] } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 7 } })}\n\n`,
        'data: [DONE]\n\n'
    ].join('');

    const aggregated = aggregateStream(text);
    assert.strictEqual(aggregated.text, 'hello world');
    assert.strictEqual(aggregated.tools[0].args, '{"path":"a"}');
    assert.strictEqual(aggregated.usage.output_tokens, 7);
    assert.strictEqual(aggregated.finishReason, 'tool_calls');
});

test('buildAnthropicMessage parses tool arguments and reports tool_use', () => {
    const message = buildAnthropicMessage({
        requestId: 'msg_1',
        model: 'm',
        text: 'done',
        tools: [{ id: 'toolu_1', name: 'Bash', args: '{"command":"ls"}' }],
        finishReason: 'tool_calls',
        usage: { input_tokens: 3, output_tokens: 4 }
    });
    assert.strictEqual(message.stop_reason, 'tool_use');
    assert.deepStrictEqual(message.content[1], {
        type: 'tool_use',
        id: 'toolu_1',
        name: 'Bash',
        input: { command: 'ls' }
    });
});

test('stop reason mapping covers length and tool use', () => {
    assert.strictEqual(mapStopReason('length', false), 'max_tokens');
    assert.strictEqual(mapStopReason(null, true), 'tool_use');
    assert.strictEqual(mapStopReason('stop', false), 'end_turn');
});