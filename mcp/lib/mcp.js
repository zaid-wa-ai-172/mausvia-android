'use strict';

const cfgmod = require('./config');
const providers = require('./providers');
const googleTools = require('../tools/google');
const notionTools = require('../tools/notion');
const githubTools = require('../tools/github');
const slackTools = require('../tools/slack');
const browserTools = require('../tools/browser');
const computerTools = require('../tools/computer');
const desktopTools = require('../tools/desktop');
const browser = require('./browser');

const NAME = 'mausvia-mcp';
const VERSION = '1.2.0';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL = '2025-06-18';

const INSTRUCTIONS = [
  'Mausvia is Zaid\'s Android AI chat app. This server gives you its model providers and its connected apps.',
  'Models: list_providers shows which providers have keys, list_models shows the model ids for one provider, chat sends a prompt to any of them (including OpenAI and Anthropic models) with your own keys.',
  'Connectors: Gmail, Google Drive, Notion, GitHub and Slack tools. connector_status says what is set up and what is missing.',
  'Write tools (send email, post to Slack, create issues or Notion pages) only exist when the server config allows writes.',
  'Computers: computer_status lists the backends. "This computer" is the opt-in shell and files folder on the host (no isolation). The local VM is a per-bot container desktop (Docker or Podman) with its own filesystem, its own browser and a VNC screen; desktop_start, desktop_stop, desktop_screenshot, desktop_exec, desktop_open_url and desktop_read_page drive it. Cloud desktops are not part of this server.',
  'Bots: every bot has its own browser (its own cookies and logins, never shared) and its own scratch folder. bot_list shows them; browser_open, browser_read, browser_click, browser_type and browser_screenshot drive a bot\'s browser; bot_write_file and bot_list_files work in its folder. bot_shell only exists when the server config enables it, and it is a shell on the host, not a virtual machine.',
].join(' ');

function modelTools() {
  return [
    {
      name: 'list_providers',
      description: 'List the chat providers this server can reach, which of them already have an API key, and the default provider and model.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const cfg = cfgmod.load();
        const defaults = cfgmod.defaults(cfg);
        const rows = Object.values(providers.PROVIDERS).map((p) => {
          const hasKey = p.id === 'ollama' ? 'local server' : providers.keyFor(cfg, p) ? 'key set' : 'no key';
          return `${p.id} | ${p.name} | ${p.group} | ${hasKey} | ${p.kind === 'openai' ? 'openai-compatible' : p.kind}`;
        });
        return [
          `default: ${defaults.provider || '(none)'} / ${defaults.model || '(none)'}`,
          'id | name | group | key | api',
          ...rows,
        ].join('\n');
      },
    },
    {
      name: 'list_models',
      description: 'List the model ids a provider offers, read live from that provider. Use one of these ids in chat.',
      inputSchema: {
        type: 'object',
        properties: { provider: { type: 'string', description: 'Provider id from list_providers, e.g. openai, anthropic, groq, gemini' } },
        required: ['provider'],
      },
      handler: async (args) => {
        const models = await providers.listModels(args);
        if (!models.length) return 'The provider returned no models.';
        return models.map((m) => (m.label ? `${m.id} | ${m.label}` : m.id)).join('\n');
      },
    },
    {
      name: 'chat',
      description: 'Send a chat to one model and get its reply. Works with every provider in the app, so a Claude client can call GPT models and the other way round. Pass prompt for one turn, or messages for a conversation.',
      inputSchema: {
        type: 'object',
        properties: {
          provider: { type: 'string', description: 'Provider id (default from config)' },
          model: { type: 'string', description: 'Model id from list_models' },
          prompt: { type: 'string', description: 'One user message' },
          messages: {
            type: 'array',
            description: 'Full conversation instead of prompt',
            items: {
              type: 'object',
              properties: { role: { type: 'string', enum: ['user', 'assistant', 'system'] }, content: { type: 'string' } },
              required: ['role', 'content'],
            },
          },
          system: { type: 'string', description: 'System instructions' },
          temperature: { type: 'number' },
          max_tokens: { type: 'integer', description: 'Default 2048' },
          effort: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Reasoning effort where the provider supports it' },
        },
      },
      handler: async (args) => {
        const out = await providers.chat(args);
        const usage = out.usage ? `\n\n[${out.provider}/${out.model} · ${JSON.stringify(out.usage)}]` : `\n\n[${out.provider}/${out.model}]`;
        return out.text + usage;
      },
    },
    {
      name: 'connector_status',
      description: 'Show which connectors are set up (Gmail, Drive, Notion, GitHub, Slack) and exactly what is missing for the ones that are not.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const cfg = cfgmod.load();
        const googleGaps = require('./google-auth').missing(cfg);
        const line = (name, gaps) => `${name} | ${gaps.length ? `not set up: ${gaps.join(', ')}` : 'ready'}`;
        return [
          line('gmail + drive', googleGaps),
          line('notion', (process.env.NOTION_TOKEN || cfgmod.connector(cfg, 'notion').token) ? [] : ['NOTION_TOKEN']),
          line('github', (process.env.GITHUB_TOKEN || cfgmod.connector(cfg, 'github').token) ? [] : ['GITHUB_TOKEN']),
          line('slack', (process.env.SLACK_BOT_TOKEN || cfgmod.connector(cfg, 'slack').token) ? [] : ['SLACK_BOT_TOKEN']),
          `writes | ${cfgmod.writesAllowed(cfg) ? 'enabled (send/post/create tools are listed)' : 'disabled (read-only tools only)'}`,
          `config file | ${cfgmod.CONFIG_PATH}`,
        ].join('\n');
      },
    },
  ];
}

function allWithModelsAndConnectors(groups, cfg) {
  const out = groups.flat();
  const seen = new Set();
  for (const tool of out) {
    if (seen.has(tool.name)) throw new Error(`duplicate tool name ${tool.name}`);
    seen.add(tool.name);
  }
  return out;
}

function buildTools() {
  const cfg = cfgmod.load();
  const groups = [modelTools(), googleTools.read, notionTools.read, githubTools.read, slackTools.read];
  if (cfgmod.writesAllowed(cfg)) {
    groups.push(googleTools.write, notionTools.write, githubTools.write, slackTools.write);
  }
  const localTools = String(process.env.MAUSVIA_LOCAL || '0') === '1' || cfgmod.localToolsEnabled(cfg);
  if (!localTools) return allWithModelsAndConnectors(groups, cfg);
  const browserReady = browser.available();
  const alwaysOn = new Set(['bot_list', 'bot_create', 'browser_status']);
  groups.push(browserTools.TOOLS.filter((t) => browserReady || alwaysOn.has(t.name)));
  groups.push(computerTools.TOOLS);
  if (cfgmod.shellAllowed(cfg)) groups.push([computerTools.SHELL_TOOL]);
  groups.push(desktopTools.desktopEnabled() ? desktopTools.TOOLS : desktopTools.TOOLS.filter((t) => t.name === 'desktop_status'));
  const all = groups.flat();
  const seen = new Set();
  for (const tool of all) {
    if (seen.has(tool.name)) throw new Error(`duplicate tool name ${tool.name}`);
    seen.add(tool.name);
  }
  return all;
}

function asResult(value) {
  if (value && typeof value === 'object' && Array.isArray(value.content)) return value;
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: 'text', text: text }] };
}

function errorResult(err) {
  const message = err && err.message ? err.message : String(err);
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

async function handleToolsCall(params) {
  const name = params && params.name;
  const args = (params && params.arguments) || {};
  if (!name) return errorResult(new Error('tools/call needs a name'));
  const tools = buildTools();
  const tool = tools.find((t) => t.name === name);
  if (!tool) {
    const known = tools.map((t) => t.name).join(', ');
    return errorResult(new Error(`unknown tool "${name}". Available: ${known}`));
  }
  try {
    return asResult(await tool.handler(args));
  } catch (err) {
    return errorResult(err);
  }
}

async function handle(message) {
  const { id, method, params } = message || {};
  const isRequest = id !== undefined && id !== null;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, msg) => ({ jsonrpc: '2.0', id, error: { code, message: msg } });

  switch (method) {
    case 'initialize': {
      const asked = params && params.protocolVersion;
      const version = PROTOCOL_VERSIONS.includes(asked) ? asked : DEFAULT_PROTOCOL;
      return reply({
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: NAME, version: VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
    case 'notifications/roots/list_changed':
      return null;
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: buildTools().map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
    case 'tools/call':
      return reply(await handleToolsCall(params));
    case 'resources/list':
      return reply({ resources: [] });
    case 'resources/templates/list':
      return reply({ resourceTemplates: [] });
    case 'prompts/list':
      return reply({ prompts: [] });
    case 'logging/setLevel':
      return reply({});
    default:
      if (!isRequest) return null;
      return fail(-32601, `method not found: ${method}`);
  }
}

module.exports = { NAME, VERSION, handle, buildTools, PROTOCOL_VERSIONS };
