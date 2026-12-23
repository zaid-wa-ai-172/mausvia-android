'use strict';

const { request } = require('./http');
const cfgmod = require('./config');

const GEMINI_BASE = (process.env.MAUSVIA_GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');

const LIST = [
  ['gemini', 'Gemini', null, 'gemini', 'Free tier', 'AIza...'],
  ['groq', 'Groq', 'https://api.groq.com/openai/v1', 'openai', 'Free tier', 'gsk_...'],
  ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'openai', 'Free tier', 'sk-or-...'],
  ['nvidia', 'NVIDIA NIM', 'https://integrate.api.nvidia.com/v1', 'openai', 'Free tier', 'nvapi-...'],
  ['cloudflare', 'Cloudflare Workers AI', 'https://api.cloudflare.com/client/v4/accounts/{acct}/ai/v1', 'openai', 'Free tier', 'API token'],
  ['cerebras', 'Cerebras', 'https://api.cerebras.ai/v1', 'openai', 'Free tier', 'csk-...'],
  ['cohere', 'Cohere', 'https://api.cohere.ai/compatibility/v1', 'openai', 'Free tier', 'API key'],
  ['sambanova', 'SambaNova', 'https://api.sambanova.ai/v1', 'openai', 'Free tier', 'API key'],
  ['huggingface', 'Hugging Face', 'https://router.huggingface.co/v1', 'openai', 'Free tier', 'hf_...'],
  ['ollama', 'Ollama (your own server)', '{ollama}/v1', 'openai', 'Free tier', '(optional)'],
  ['mistral', 'Mistral', 'https://api.mistral.ai/v1', 'openai', 'Free tier', 'API key'],
  ['vercel', 'Vercel AI Gateway', 'https://ai-gateway.vercel.sh/v1', 'openai', 'Free tier', 'vck_...'],
  ['openai', 'OpenAI', 'https://api.openai.com/v1', 'openai', 'Paid', 'sk-...'],
  ['anthropic', 'Anthropic Claude', 'https://api.anthropic.com/v1', 'anthropic', 'Paid', 'sk-ant-...'],
  ['xai', 'xAI Grok', 'https://api.x.ai/v1', 'openai', 'Paid', 'xai-...'],
  ['deepseek', 'DeepSeek', 'https://api.deepseek.com/v1', 'openai', 'Paid', 'sk-...'],
  ['together', 'Together AI', 'https://api.together.xyz/v1', 'openai', 'Paid', 'API key'],
  ['fireworks', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1', 'openai', 'Paid', 'fw_...'],
  ['deepinfra', 'DeepInfra', 'https://api.deepinfra.com/v1/openai', 'openai', 'Paid', 'API key'],
  ['ai21', 'AI21 Labs', 'https://api.ai21.com/studio/v1', 'openai', 'Paid', 'API key'],
  ['moonshot', 'Moonshot Kimi', 'https://api.moonshot.ai/v1', 'openai', 'Paid', 'sk-...'],
  ['zai', 'Z.ai GLM', 'https://api.z.ai/api/paas/v4', 'openai', 'Paid', 'API key'],
  ['minimax', 'MiniMax', 'https://api.minimax.io/v1', 'openai', 'Paid', 'API key'],
  ['qwen', 'Alibaba Qwen', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'openai', 'Paid', 'sk-...'],
  ['baseten', 'Baseten', 'https://inference.baseten.co/v1', 'openai', 'Paid', 'API key'],
  ['novita', 'Novita AI', 'https://api.novita.ai/openai', 'openai', 'Paid', 'API key'],
  ['siliconflow', 'SiliconFlow', 'https://api.siliconflow.com/v1', 'openai', 'Paid', 'sk-...'],
];

const PROVIDERS = {};
for (const [id, name, base, kind, group, placeholder] of LIST) {
  PROVIDERS[id] = { id, name, base, kind, group, placeholder };
}

function entry(id) {
  const provider = PROVIDERS[String(id || '').toLowerCase()];
  if (!provider) {
    throw new Error(`unknown provider "${id}". Call list_providers for the ids this server knows.`);
  }
  return provider;
}

function baseUrl(cfg, provider) {
  if (provider.id === 'ollama') {
    const url = cfgmod.providerBase(cfg, 'ollama', 'http://127.0.0.1:11434');
    return url.replace(/\/+$/, '').replace(/\/v1$/, '') + '/v1';
  }
  let base = cfgmod.providerBase(cfg, provider.id, provider.base);
  if (provider.id === 'cloudflare') {
    const account = cfgmod.providerAccount(cfg, 'cloudflare');
    if (!account) throw new Error('Cloudflare Workers AI needs an account id: set CLOUDFLARE_ACCOUNT_ID or providers.cloudflare.account in config.json');
    base = base.replace('{acct}', encodeURIComponent(account));
  }
  return base.replace(/\/+$/, '');
}

function keyFor(cfg, provider) {
  return cfgmod.providerKey(cfg, provider.id);
}

function configured(cfg) {
  return Object.values(PROVIDERS).filter((p) => (p.id === 'ollama' ? true : Boolean(keyFor(cfg, p))));
}

function messagesFrom(args) {
  if (Array.isArray(args.messages) && args.messages.length) {
    return args.messages.map((m) => {
      const role = m && m.role;
      const content = m && typeof m.content === 'string' ? m.content : '';
      if (!role || !content) throw new Error('every message needs a role and string content');
      if (!['user', 'assistant', 'system'].includes(role)) throw new Error(`bad message role "${role}"`);
      return { role, content };
    });
  }
  if (typeof args.prompt === 'string' && args.prompt.trim()) return [{ role: 'user', content: args.prompt }];
  throw new Error('pass either prompt or messages');
}

function textOf(parts) {
  return parts.filter(Boolean).join('').trim();
}

async function chat(args) {
  const cfg = cfgmod.load();
  const provider = entry(args.provider || cfgmod.defaults(cfg).provider || 'groq');
  const model = String(args.model || cfgmod.defaults(cfg).model || '').trim();
  if (!model) throw new Error(`no model given for ${provider.name}. Call list_models with provider "${provider.id}" and pass model.`);
  const key = keyFor(cfg, provider);
  if (!key && provider.id !== 'ollama') {
    throw new Error(`${provider.name} has no API key. Set ${provider.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY or providers.${provider.id}.key in config.json.`);
  }
  const messages = messagesFrom(args);
  const system = typeof args.system === 'string' && args.system.trim() ? args.system : '';
  const temperature = typeof args.temperature === 'number' ? args.temperature : undefined;
  const maxTokens = Number(args.max_tokens) > 0 ? Math.floor(Number(args.max_tokens)) : 2048;
  const base = baseUrl(cfg, provider);
  let payload;
  let url;
  let headers = { 'content-type': 'application/json' };

  if (provider.kind === 'gemini') {
    url = `${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`;
    headers['x-goog-api-key'] = key;
    payload = {
      contents: messages.filter((m) => m.role !== 'system').map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: { maxOutputTokens: maxTokens },
    };
    const sys = system || messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    if (sys) payload.systemInstruction = { parts: [{ text: sys }] };
    if (temperature !== undefined) payload.generationConfig.temperature = temperature;
  } else if (provider.kind === 'anthropic') {
    url = `${base}/messages`;
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    payload = {
      model,
      max_tokens: maxTokens,
      messages: messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content })),
    };
    const sys = system || messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    if (sys) payload.system = sys;
    if (temperature !== undefined) payload.temperature = temperature;
  } else {
    url = `${base}/chat/completions`;
    if (key) headers.authorization = `Bearer ${key}`;
    payload = {
      model,
      messages: (system ? [{ role: 'system', content: system }] : []).concat(messages.map((m) => ({ role: m.role, content: m.content }))),
      max_tokens: maxTokens,
    };
    if (temperature !== undefined) payload.temperature = temperature;
    if (args.effort) payload.reasoning_effort = String(args.effort);
  }

  const res = await request(url, { method: 'POST', headers, body: JSON.stringify(payload) });

  let text = '';
  let usage = null;
  if (provider.kind === 'gemini') {
    const candidate = (res.candidates || [])[0] || {};
    const parts = ((candidate.content || {}).parts || []).filter((p) => !p.thought);
    text = textOf(parts.map((p) => p.text));
    usage = res.usageMetadata || null;
    if (!text && res.promptFeedback && res.promptFeedback.blockReason) {
      throw new Error(`Gemini blocked the prompt: ${res.promptFeedback.blockReason}`);
    }
  } else if (provider.kind === 'anthropic') {
    text = textOf((res.content || []).map((c) => (c.type === 'text' ? c.text : '')));
    usage = res.usage || null;
  } else {
    const choice = (res.choices || [])[0] || {};
    const content = (choice.message || {}).content;
    text = Array.isArray(content) ? textOf(content.map((c) => c.text || '')) : String(content || '');
    usage = res.usage || null;
  }
  if (!text) throw new Error(`${provider.name} returned no text for ${model}`);
  return { provider: provider.id, model, text, usage };
}

async function listModels(args) {
  const cfg = cfgmod.load();
  const provider = entry(args.provider);
  const key = keyFor(cfg, provider);
  if (!key && provider.id !== 'ollama') {
    throw new Error(`${provider.name} has no API key. Set ${provider.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY or providers.${provider.id}.key in config.json.`);
  }
  const base = baseUrl(cfg, provider);
  let models = [];
  if (provider.kind === 'gemini') {
    const res = await request(`${GEMINI_BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
    models = (res.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => ({ id: String(m.name || '').replace(/^models\//, ''), label: m.displayName || '' }));
  } else if (provider.kind === 'anthropic') {
    const res = await request(`${base}/models?limit=100`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
    models = (res.data || []).map((m) => ({ id: m.id, label: m.display_name || '' }));
  } else {
    const headers = key ? { authorization: `Bearer ${key}` } : {};
    const res = await request(`${base}/models`, { headers });
    const arr = Array.isArray(res) ? res : res.data || res.models || res.result || [];
    models = arr
      .map((m) => (typeof m === 'string' ? { id: m } : { id: m.id || m.name || m.model, label: m.display_name || '' }))
      .filter((m) => m.id);
  }
  models.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return models;
}

module.exports = { PROVIDERS, entry, configured, chat, listModels, baseUrl, keyFor };
