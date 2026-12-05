'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
    anthropicToOpenAI,
    convertAnthropicMessages,
    finalizeChatBody,
    normalizeToolChoice,
    clampMaxTokens,
    resolveModel
} = require('../lib/transform');

test('system prompt becomes a system message and max_tokens is preserved', () => {
    const body = anthropicToOpenAI({
        model: 'claude-sonnet-4-5',
        max_tokens: 512,
        system: [{ type: 'text', text: 'You are Claude Code.' }],
        messages: [{ role: 'user', content: 'hi' }]
    }, { model: 'mimo-v2.6-flash-free' });

    assert.strictEqual(body.messages[0].role, 'system');
    assert.strictEqual(body.messages[0].content, 'You are Claude Code.');
    assert.strictEqual(body.max_tokens, 512);
    assert.strictEqual(body.stream, true);
});

test('tool_use and tool_result history convert to OpenAI shapes', () => {
    const body = anthropicToOpenAI({
        max_tokens: 100,
        messages: [
            { role: 'user', content: 'list files' },
            {
                role: 'assistant',
                content: [
                    { type: 'text', text: 'Running ls' },
                    { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }
                ]
            },
            {
                role: 'user',
                content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.txt' }]
            }
        ]
    }, { model: 'mimo-v2.6-flash-free' });

    assert.strictEqual(body.messages[1].role, 'assistant');
    assert.strictEqual(body.messages[1].content, 'Running ls');
    assert.strictEqual(body.messages[1].tool_calls[0].function.name, 'Bash');
    assert.strictEqual(body.messages[1].tool_calls[0].function.arguments, '{"command":"ls"}');
    assert.deepStrictEqual(body.messages[2], { role: 'tool', tool_call_id: 'toolu_1', content: 'a.txt' });
});

test('tool_choice maps every Anthropic variant to a valid OpenAI value', () => {
    assert.strictEqual(normalizeToolChoice(undefined, true), 'auto');
    assert.strictEqual(normalizeToolChoice({ type: 'auto' }, true), 'auto');
    assert.strictEqual(normalizeToolChoice({ type: 'any' }, true), 'required');
    assert.deepStrictEqual(normalizeToolChoice({ type: 'tool', name: 'Bash' }, true), {
        type: 'function',
        function: { name: 'Bash' }
    });
    assert.strictEqual(normalizeToolChoice(undefined, false), undefined);
});

test('finalize forces streaming, drops adaptive reasoning_effort and fingerprints the body', () => {
    const body = anthropicToOpenAI({
        max_tokens: 256,
        system: 'sys',
        reasoning_effort: 'auto',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{ name: 'Bash', description: 'run', input_schema: { type: 'object', properties: { command: { type: 'string' } } } }]
    }, { model: 'mimo-v2.6-flash-free' });

    body.reasoning_effort = 'auto';
    const map = finalizeChatBody(body, {});

    assert.strictEqual(body.stream, true);
    assert.strictEqual(body.reasoning_effort, undefined);
    assert.deepStrictEqual(body.tools.map((tool) => tool.function.name).sort(), ['Bash', 'read', 'shell']);
    assert.match(body.messages[0].content, /<env>/);
    assert.strictEqual(body.tool_choice, 'auto');
    assert.strictEqual(map.size, 0);
});

test('assistant history gets a reasoning_content placeholder', () => {
    const body = {
        stream: true,
        messages: [
            { role: 'user', content: 'hi' },
            { role: 'assistant', content: 'hello' }
        ]
    };
    finalizeChatBody(body, {});
    const assistant = body.messages.find((message) => message.role === 'assistant');
    assert.strictEqual(assistant.reasoning_content, ' ');
});

test('max_tokens is clamped to the model output limit', () => {
    assert.strictEqual(clampMaxTokens(32000, { limit: { output: 8000 } }), 8000);
    assert.strictEqual(clampMaxTokens(1000, { limit: { output: 8000 } }), 1000);
    assert.strictEqual(clampMaxTokens(undefined, null), 32000);
});

test('only free models are honoured, everything else falls back to the default', () => {
    const models = [
        { id: 'mimo-v2.6-flash-free', cost: { text: { output: { price: 0 } } } },
        { id: 'claude-sonnet-5', cost: { text: { output: { price: 3 } } } }
    ];
    assert.strictEqual(resolveModel('claude-sonnet-5', models), 'mimo-v2.6-flash-free');
    assert.strictEqual(resolveModel('mimo-v2.6-flash-free', models), 'mimo-v2.6-flash-free');
});

test('image blocks become OpenAI image_url parts', () => {
    const messages = convertAnthropicMessages({
        messages: [{
            role: 'user',
            content: [
                { type: 'text', text: 'what is this?' },
                { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
            ]
        }]
    });
    const parts = messages[0].content;
    assert.strictEqual(parts[0].text, 'what is this?');
    assert.strictEqual(parts[1].image_url.url, 'data:image/png;base64,AAAA');
});