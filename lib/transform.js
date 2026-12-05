'use strict';

const { DEFAULT_MODEL, DEFAULT_MAX_TOKENS } = require('./config');
const { applyFingerprintTools } = require('./fingerprint');
const { mapModel } = require('./settings');

function clampMaxTokens(value, modelMeta) {
    const requested = Number(value);
    const fallback = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_MAX_TOKENS;
    const limit = Number(modelMeta?.limit?.output);
    if (Number.isFinite(limit) && limit > 0) return Math.min(fallback, limit);
    return fallback;
}

function isFreeModel(model) {
    if (!model) return false;
    if (typeof model.id === 'string' && /-free$/i.test(model.id)) return true;
    const price = model?.cost?.text?.output?.price;
    return price === 0;
}

/**
 * Pick the upstream model. A model the caller names is honoured only when the
 * live catalogue says it is free; everything else is folded onto the default
 * free model, because the keyless lane cannot reach paid models.
 */
function resolveModel(requested, models, override = DEFAULT_MODEL) {
    if (!requested) return override;
    // Dashboard-defined forwarding wins over everything else.
    const mapped = mapModel(requested);
    if (mapped) return mapped;
    const meta = Array.isArray(models) ? models.find((m) => m.id === requested) : null;
    if (meta && isFreeModel(meta)) return requested;
    return override;
}

function normalizeToolChoice(choice, hasTools) {
    if (choice === undefined || choice === null) return hasTools ? 'auto' : undefined;
    if (typeof choice === 'string') return choice;
    switch (choice.type) {
        case 'auto': return 'auto';
        case 'any': return 'required';
        case 'tool':
            return choice.name
                ? { type: 'function', function: { name: choice.name } }
                : 'auto';
        case 'none': return 'none';
        default: return hasTools ? 'auto' : undefined;
    }
}

function convertToolResultContent(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        const text = content
            .map((part) => {
                if (typeof part === 'string') return part;
                if (typeof part?.text === 'string') return part.text;
                return '';
            })
            .filter(Boolean)
            .join('\n');
        if (text) return text;
    }
    return JSON.stringify(content ?? '');
}

function imagePart(block) {
    const source = block?.source;
    if (!source) return null;
    if (source.type === 'base64' && source.data) {
        return {
            type: 'image_url',
            image_url: { url: `data:${source.media_type || 'image/png'};base64,${source.data}` }
        };
    }
    if (source.type === 'url' && source.url) {
        return { type: 'image_url', image_url: { url: source.url } };
    }
    return null;
}

function textFromBlocks(blocks) {
    return blocks
        .filter((block) => block?.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('\n');
}

function convertAnthropicMessages(body) {
    const messages = [];

    if (body.system !== undefined && body.system !== null && body.system !== '') {
        const system = Array.isArray(body.system)
            ? body.system.map((block) => block?.text || '').filter(Boolean).join('\n')
            : String(body.system);
        if (system.trim()) messages.push({ role: 'system', content: system });
    }

    for (const msg of body.messages || []) {
        if (!msg || !msg.role) continue;

        if (typeof msg.content === 'string') {
            messages.push({ role: msg.role === 'assistant' ? 'assistant' : 'user', content: msg.content });
            continue;
        }
        if (!Array.isArray(msg.content)) continue;

        if (msg.role === 'user') {
            const toolResults = msg.content.filter((block) => block?.type === 'tool_result');
            for (const block of toolResults) {
                messages.push({
                    role: 'tool',
                    tool_call_id: block.tool_use_id,
                    content: convertToolResultContent(block.content)
                });
            }

            const parts = [];
            for (const block of msg.content) {
                if (block?.type === 'text' && block.text) {
                    parts.push({ type: 'text', text: block.text });
                } else if (block?.type === 'image') {
                    const image = imagePart(block);
                    if (image) parts.push(image);
                }
            }
            if (parts.length === 1 && parts[0].type === 'text') {
                messages.push({ role: 'user', content: parts[0].text });
            } else if (parts.length) {
                messages.push({ role: 'user', content: parts });
            }
            continue;
        }

        if (msg.role === 'assistant') {
            const toolUses = msg.content.filter((block) => block?.type === 'tool_use');
            const text = textFromBlocks(msg.content);
            const assistant = { role: 'assistant', content: text || null };
            if (toolUses.length) {
                assistant.tool_calls = toolUses.map((block) => ({
                    id: block.id,
                    type: 'function',
                    function: {
                        name: block.name,
                        arguments: typeof block.input === 'string' ? block.input : JSON.stringify(block.input ?? {})
                    }
                }));
            }
            messages.push(assistant);
        }
    }

    return messages;
}

function convertAnthropicTools(tools) {
    if (!Array.isArray(tools)) return [];
    return tools
        .filter((tool) => tool && typeof tool.name === 'string' && tool.name.trim())
        .map((tool) => ({
            type: 'function',
            function: {
                name: tool.name,
                description: tool.description || '',
                parameters: tool.input_schema || { type: 'object', properties: {} }
            }
        }));
}

/**
 * Anthropic Messages -> OpenAI Chat Completions body, before fingerprinting.
 */
function anthropicToOpenAI(body, { model, modelMeta } = {}) {
    const messages = convertAnthropicMessages(body);
    const tools = convertAnthropicTools(body.tools);

    const openai = {
        model: model || DEFAULT_MODEL,
        messages,
        max_tokens: clampMaxTokens(body.max_tokens, modelMeta),
        stream: true
    };

    if (tools.length) openai.tools = tools;
    const choice = normalizeToolChoice(body.tool_choice, tools.length > 0);
    if (choice !== undefined) openai.tool_choice = choice;

    for (const key of ['temperature', 'top_p']) {
        if (typeof body[key] === 'number') openai[key] = body[key];
    }
    if (Array.isArray(body.stop_sequences) && body.stop_sequences.length) {
        openai.stop = body.stop_sequences;
    }

    return openai;
}

function injectReasoningPlaceholder(body) {
    if (!Array.isArray(body?.messages)) return;
    body.messages = body.messages.map((msg) => {
        if (msg?.role !== 'assistant') return msg;
        if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.length) return msg;
        return { ...msg, reasoning_content: ' ' };
    });
}

/**
 * Final pass shared by both public endpoints. Enforces upstream requirements:
 * streaming only, usage reporting, no adaptive reasoning_effort, and the
 * free-tier body fingerprint.
 *
 * @returns {Map<string,string>} tool rename map (sent -> caller)
 */
function finalizeChatBody(body, { modelMeta } = {}) {
    body.model = body.model || DEFAULT_MODEL;
    body.stream = true;
    if (!body.stream_options) body.stream_options = { include_usage: true };

    // Claude Code sends thinking:{type:"adaptive"}, which arrives as
    // reasoning_effort "auto"; the free lane rejects it with 400 Invalid option.
    if (body.reasoning_effort === 'auto') delete body.reasoning_effort;

    body.max_tokens = clampMaxTokens(body.max_tokens, modelMeta);
    injectReasoningPlaceholder(body);

    if (body.tool_choice === 'none') {
        // Upstream answers tool_choice "none" with 403; keep the required
        // fingerprint tools and let the system note discourage their use.
        delete body.tool_choice;
        body.tools = (body.tools || []).filter((tool) => {
            const name = tool?.function?.name;
            return name === 'read' || name === 'shell';
        });
    }

    const map = applyFingerprintTools(body);

    if (!body.tools.length) {
        delete body.tools;
        delete body.tool_choice;
    } else if (body.tool_choice === undefined) {
        body.tool_choice = 'auto';
    }

    return map;
}

function estimateTokenCount(value) {
    if (value == null) return 0;
    if (typeof value === 'string') return Math.max(1, Math.ceil(value.length / 4));
    if (Array.isArray(value)) return value.reduce((total, item) => total + estimateTokenCount(item), 0);
    if (typeof value === 'object') {
        return Object.values(value).reduce((total, item) => total + estimateTokenCount(item), 0);
    }
    return Math.max(1, Math.ceil(String(value).length / 4));
}

module.exports = {
    anthropicToOpenAI,
    convertAnthropicMessages,
    convertAnthropicTools,
    finalizeChatBody,
    injectReasoningPlaceholder,
    clampMaxTokens,
    normalizeToolChoice,
    resolveModel,
    isFreeModel,
    estimateTokenCount
};