'use strict';

const { StringDecoder } = require('string_decoder');
const { restoreToolNames } = require('./fingerprint');

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function randomBase62(length) {
    const crypto = require('crypto');
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) out += BASE62[bytes[i] % 62];
    return out;
}

function mapStopReason(finishReason, sawToolUse) {
    if (finishReason === 'tool_calls' || sawToolUse) return 'tool_use';
    if (finishReason === 'length') return 'max_tokens';
    if (finishReason === 'content_filter') return 'refusal';
    return 'end_turn';
}

function sse(event, data) {
    return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Anthropic usage block from an OpenAI-style usage object. `prompt_tokens`
 * includes cache hits, while Anthropic reports non-cached `input_tokens`
 * separately and breaks the rest into cache_read / cache_creation.
 */
function anthropicUsage(usage, fallbackInput = 0) {
    const prompt = Number.isFinite(usage?.input_tokens) ? usage.input_tokens : fallbackInput;
    const cached = Number.isFinite(usage?.cached_tokens) ? usage.cached_tokens : 0;
    const created = Number.isFinite(usage?.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : 0;
    const fresh = Math.max(0, prompt - cached - created);
    const out = {
        input_tokens: fresh,
        output_tokens: usage?.output_tokens || 0
    };
    if (cached > 0) out.cache_read_input_tokens = cached;
    if (created > 0) out.cache_creation_input_tokens = created;
    if (usage?.cached_output_tokens > 0) out.cache_read_output_tokens = usage.cached_output_tokens;
    return out;
}

function parseUsage(raw, usage) {
    if (!raw || typeof raw !== 'object') return;
    if (Number.isFinite(raw.prompt_tokens)) usage.input_tokens = raw.prompt_tokens;
    if (Number.isFinite(raw.completion_tokens)) usage.output_tokens = raw.completion_tokens;
    if (Number.isFinite(raw.input_tokens)) usage.input_tokens = raw.input_tokens;
    if (Number.isFinite(raw.output_tokens)) usage.output_tokens = raw.output_tokens;

    // Cache-hit accounting. OpenAI-compatible upstreams report prompt cache
    // hits under prompt_tokens_details.cached_tokens (or input_tokens_details);
    // Anthropic-shaped usage uses cache_read_input_tokens / cache_creation_*.
    const details = raw.prompt_tokens_details || raw.input_tokens_details || {};
    const outputDetails = raw.completion_tokens_details || raw.output_tokens_details || {};
    const cached = details.cached_tokens
        ?? raw.prompt_cache_hit_tokens
        ?? raw.cache_read_input_tokens
        ?? raw.cache_read_tokens;
    if (Number.isFinite(cached)) usage.cached_tokens = cached;
    const created = raw.cache_creation_input_tokens
        ?? raw.cache_write_tokens
        ?? details.cache_creation_tokens;
    if (Number.isFinite(created)) usage.cache_creation_input_tokens = created;
    const cachedOutput = outputDetails.cached_tokens
        ?? raw.cached_output_tokens
        ?? raw.cache_read_output_tokens;
    if (Number.isFinite(cachedOutput)) usage.cached_output_tokens = cachedOutput;
}

/**
 * Streams an OpenAI Chat Completions SSE response to the client as Anthropic
 * Messages events. Handles parallel tool calls (one content block per OpenAI
 * tool index), multi-byte UTF-8 split across TCP chunks, and usage reporting.
 */
class AnthropicStreamWriter {
    constructor(res, { requestId, model, inputTokens = 0, toolNameMap = null, capture = false } = {}) {
        this.res = res;
        this.requestId = requestId;
        this.model = model;
        this.inputTokens = inputTokens;
        this.toolNameMap = toolNameMap;
        this.decoder = new StringDecoder('utf8');
        this.buffer = '';
        this.nextIndex = 0;
        this.current = null;
        this.pendingTools = new Map();
        this.startedTools = new Set();
        this.finishReason = null;
        this.usage = {
            input_tokens: inputTokens,
            output_tokens: 0,
            cached_tokens: 0,
            cache_creation_input_tokens: 0,
            cached_output_tokens: 0
        };
        this.finished = false;
        this.sawToolUse = false;
        this.started = false;
        this.capture = Boolean(capture);
        this.capturedText = '';
        this.capturedTools = [];
    }

    start() {
        if (this.started) return;
        this.started = true;
        this.res.write(sse('message_start', {
            type: 'message_start',
            message: {
                id: this.requestId,
                type: 'message',
                role: 'assistant',
                content: [],
                model: this.model,
                stop_reason: null,
                stop_sequence: null,
                usage: { input_tokens: this.inputTokens, output_tokens: 0 }
            }
        }));
    }

    closeCurrent() {
        if (!this.current) return;
        this.res.write(sse('content_block_stop', {
            type: 'content_block_stop',
            index: this.current.index
        }));
        this.current = null;
    }

    startText() {
        if (this.current?.type === 'text') return this.current;
        this.closeCurrent();
        const block = { type: 'text', index: this.nextIndex++ };
        this.current = block;
        this.res.write(sse('content_block_start', {
            type: 'content_block_start',
            index: block.index,
            content_block: { type: 'text', text: '' }
        }));
        return block;
    }

    startTool(toolIndex) {
        if (this.current?.type === 'tool' && this.current.toolIndex === toolIndex) return this.current;
        this.closeCurrent();

        const meta = this.pendingTools.get(toolIndex) || {};
        const sentName = meta.name || 'tool';
        const name = this.toolNameMap?.get(sentName) || sentName;
        const block = {
            type: 'tool',
            index: this.nextIndex++,
            toolIndex,
            id: meta.id || `toolu_${randomBase62(24)}`,
            name
        };
        this.current = block;
        this.startedTools.add(toolIndex);
        this.sawToolUse = true;
        if (this.capture) this.capturedTools.push(name);
        this.res.write(sse('content_block_start', {
            type: 'content_block_start',
            index: block.index,
            content_block: { type: 'tool_use', id: block.id, name, input: {} }
        }));
        return block;
    }

    textDelta(text) {
        if (this.capture && this.capturedText.length < 4000) {
            this.capturedText += text;
        }
        const block = this.startText();
        this.res.write(sse('content_block_delta', {
            type: 'content_block_delta',
            index: block.index,
            delta: { type: 'text_delta', text }
        }));
    }

    toolDelta(toolCall) {
        const toolIndex = Number.isInteger(toolCall.index) ? toolCall.index : 0;
        const fn = toolCall.function || {};
        if (toolCall.id || fn.name) {
            const previous = this.pendingTools.get(toolIndex) || {};
            this.pendingTools.set(toolIndex, {
                id: toolCall.id || previous.id,
                name: fn.name || previous.name
            });
        }

        const args = fn.arguments;
        if (typeof args === 'string' && args.length) {
            const block = this.startTool(toolIndex);
            this.res.write(sse('content_block_delta', {
                type: 'content_block_delta',
                index: block.index,
                delta: { type: 'input_json_delta', partial_json: args }
            }));
            return;
        }

        // A delta that only carries id/name still opens the block, so clients
        // see the tool immediately even when the model emits empty arguments.
        if (toolCall.id || fn.name) this.startTool(toolIndex);
    }

    /** Emit a complete tool_use block from a non-streamed payload. */
    emitToolBlock(toolIndex, id, name, argsJson) {
        this.pendingTools.set(toolIndex, { id, name });
        const block = this.startTool(toolIndex);
        if (argsJson) {
            this.res.write(sse('content_block_delta', {
                type: 'content_block_delta',
                index: block.index,
                delta: { type: 'input_json_delta', partial_json: argsJson }
            }));
        }
        this.closeCurrent();
    }

    handleChunk(chunk) {
        this.buffer += this.decoder.write(chunk);
        const lines = this.buffer.split('\n');
        this.buffer = lines.pop() || '';

        for (const rawLine of lines) {
            const line = rawLine.trimEnd();
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data) continue;
            if (data === '[DONE]') {
                this.finish();
                return;
            }
            let parsed;
            try {
                parsed = JSON.parse(data);
            } catch {
                continue;
            }
            this.handleEvent(parsed);
        }
    }

    handleEvent(parsed) {
        parseUsage(parsed.usage, this.usage);
        const choice = parsed.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) this.finishReason = choice.finish_reason;

        const delta = choice.delta || {};
        if (typeof delta.content === 'string' && delta.content.length) this.textDelta(delta.content);
        if (Array.isArray(delta.tool_calls)) {
            for (const toolCall of delta.tool_calls) this.toolDelta(toolCall);
        }
    }

    finish() {
        if (this.finished) return;
        this.finished = true;

        this.buffer += this.decoder.end();
        if (this.buffer.startsWith('data:')) {
            const data = this.buffer.slice(5).trim();
            if (data && data !== '[DONE]') {
                try { this.handleEvent(JSON.parse(data)); } catch { /* ignore */ }
            }
        }

        // Tools that were announced but never carried arguments still need a block.
        for (const toolIndex of this.pendingTools.keys()) {
            if (!this.startedTools.has(toolIndex)) this.startTool(toolIndex);
        }

        if (!this.current && this.nextIndex === 0) this.startText();
        this.closeCurrent();

        const usagePatch = anthropicUsage(this.usage, this.inputTokens);
        this.res.write(sse('message_delta', {
            type: 'message_delta',
            delta: {
                stop_reason: mapStopReason(this.finishReason, this.sawToolUse),
                stop_sequence: null
            },
            usage: usagePatch
        }));
        this.res.write(sse('message_stop', { type: 'message_stop' }));
        if (!this.res.writableEnded) this.res.end();
    }
}

/**
 * Collect an OpenAI SSE body into a single message, for callers that asked for
 * a non-streaming response.
 */
function aggregateStream(text, toolNameMap = null) {
    const state = {
        text: '',
        tools: new Map(),
        order: [],
        finishReason: null,
        usage: { input_tokens: 0, output_tokens: 0, cached_tokens: 0, cache_creation_input_tokens: 0, cached_output_tokens: 0 }
    };

    for (const rawLine of String(text).split('\n')) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let parsed;
        try { parsed = JSON.parse(data); } catch { continue; }

        parseUsage(parsed.usage, state.usage);
        const choice = parsed.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) state.finishReason = choice.finish_reason;

        const delta = choice.delta || {};
        if (typeof delta.content === 'string') state.text += delta.content;

        for (const toolCall of delta.tool_calls || []) {
            const toolIndex = Number.isInteger(toolCall.index) ? toolCall.index : 0;
            if (!state.tools.has(toolIndex)) {
                state.tools.set(toolIndex, { id: toolCall.id, name: '', args: '' });
                state.order.push(toolIndex);
            }
            const entry = state.tools.get(toolIndex);
            if (toolCall.id) entry.id = toolCall.id;
            if (toolCall.function?.name) entry.name = toolCall.function.name;
            if (typeof toolCall.function?.arguments === 'string') entry.args += toolCall.function.arguments;
        }
    }

    const tools = state.order.map((index) => {
        const entry = state.tools.get(index);
        return {
            id: entry.id || `toolu_${randomBase62(24)}`,
            name: (toolNameMap?.get(entry.name) || entry.name || 'tool'),
            args: entry.args
        };
    });

    return {
        text: state.text,
        tools,
        finishReason: state.finishReason,
        usage: state.usage
    };
}

function buildAnthropicMessage({ requestId, model, text, tools, finishReason, usage, inputTokens = 0 }) {
    const content = [];
    if (text) content.push({ type: 'text', text });
    for (const tool of tools || []) {
        let input = {};
        try {
            input = tool.args ? JSON.parse(tool.args) : {};
        } catch {
            input = {};
        }
        content.push({ type: 'tool_use', id: tool.id, name: tool.name, input });
    }

    const messageUsage = anthropicUsage(usage, inputTokens);

    return {
        id: requestId,
        type: 'message',
        role: 'assistant',
        content,
        model,
        stop_reason: mapStopReason(finishReason, (tools || []).length > 0),
        stop_sequence: null,
        usage: messageUsage
    };
}

function buildOpenAICompletion({ requestId, model, text, tools, finishReason, usage }) {
    const message = { role: 'assistant', content: text || null };
    if (tools?.length) {
        message.tool_calls = tools.map((tool) => ({
            id: tool.id,
            type: 'function',
            function: { name: tool.name, arguments: tool.args || '{}' }
        }));
    }
    const promptTokens = usage?.input_tokens || 0;
    const completionTokens = usage?.output_tokens || 0;
    const usagePayload = {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens
    };
    if (usage?.cached_tokens > 0) {
        usagePayload.prompt_tokens_details = { cached_tokens: usage.cached_tokens };
    }
    if (usage?.cache_creation_input_tokens > 0) {
        usagePayload.cache_creation_input_tokens = usage.cache_creation_input_tokens;
    }
    if (usage?.cached_output_tokens > 0) {
        usagePayload.completion_tokens_details = { cached_tokens: usage.cached_output_tokens };
    }
    return {
        id: `chatcmpl-${requestId}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [{
            index: 0,
            message,
            finish_reason: tools?.length ? 'tool_calls' : (finishReason || 'stop')
        }],
        usage: usagePayload
    };
}

module.exports = {
    AnthropicStreamWriter,
    aggregateStream,
    buildAnthropicMessage,
    buildOpenAICompletion,
    mapStopReason,
    anthropicUsage,
    restoreToolNames
};