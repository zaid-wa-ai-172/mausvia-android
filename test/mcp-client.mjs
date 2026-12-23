#!/usr/bin/env node
// Tests the app's MCP client (assets/mcp.js) outside the phone: the handshake,
// the tool list, a tool call round trip, the write-tool filter and the status
// parsing the settings page renders.
//   MCP_URL=https://mausvia-mcp.onrender.com/mcp MCP_TOKEN_FILE=/tmp/mcp_token.txt node test/mcp-client.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const url = process.env.MCP_URL || 'https://mausvia-mcp.onrender.com/mcp';
const tokenFile = process.env.MCP_TOKEN_FILE || '/tmp/mcp_token.txt';
const token = process.env.MCP_TOKEN || (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : '');

const log = [];
const store = new Map();
if (token) store.set('maus.mcp.token', token);

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  Promise,
  JSON,
  Date,
  Math,
  AbortController,
  fetch,
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  S: { mcp: { url, enabled: true, writes: false, connected: false, tools: [], info: '', error: '', checked: 0 } },
  save: () => {},
  toast: (m, e) => log.push((e ? 'error: ' : 'toast: ') + m),
  buzz: () => {},
  uid: () => 'h' + Math.random().toString(36).slice(2),
  handlers: {},
  VERSION: '7.3',
  esc: (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  page: () => ({ refresh() {} }),
  row: () => ({}),
  grp: () => ({}),
  note: () => ({}),
  togRow: () => ({}),
  stack: [],
  $: () => null,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.window.activeTools = () => [{ name: 'app_plugin_tool', description: 'built in', params: {}, req: [], run: async () => 'ok' }];
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync('assets/mcp.js', 'utf8'), sandbox);

const checks = [];
const check = (name, fn) => checks.push({ name, fn });

if (!token) {
  console.log('SKIP: no token (set MCP_TOKEN or MCP_TOKEN_FILE)');
  process.exit(0);
}

const connected = await sandbox.window.mcpConnect(true);
const M = sandbox.S.mcp;

check('connect does the MCP handshake and stores the server name', () => {
  assert.equal(connected, true, 'connect failed: ' + M.error);
  assert.ok(M.server && M.server.name, 'no serverInfo');
  assert.equal(M.server.name, 'mausvia-mcp');
});

check('the tool list arrives and is cached', () => {
  assert.ok(M.tools.length >= 18, 'only ' + M.tools.length + ' tools');
  const names = M.tools.map((t) => t.name);
  for (const n of ['chat', 'list_providers', 'connector_status', 'gmail_search', 'github_whoami']) {
    assert.ok(names.includes(n), 'missing ' + n);
  }
});

check('the bot sees the tools through activeTools()', () => {
  const tools = sandbox.window.activeTools({});
  const names = tools.map((t) => t.name);
  assert.ok(names.includes('app_plugin_tool'), 'the app tool disappeared');
  assert.ok(names.includes('mcp_connector_status'), 'no MCP tool in the loop');
  assert.ok(names.includes('mcp_chat'), 'no chat tool in the loop');
});

check('write tools are hidden while writes are off', () => {
  const names = sandbox.window.activeTools({}).map((t) => t.name);
  assert.ok(!names.includes('mcp_gmail_send'), 'gmail_send should be hidden');
});

check('a tool call round trip returns the server text', async () => {
  const tool = sandbox.window.activeTools({}).find((t) => t.name === 'mcp_connector_status');
  const out = await tool.run({});
  assert.match(out, /gmail \+ drive/i);
  assert.match(out, /writes/i);
});

check('a model provider call round trip answers', async () => {
  const tool = sandbox.window.activeTools({}).find((t) => t.name === 'mcp_list_providers');
  const out = await tool.run({});
  assert.match(out, /id \| name \| group \| key/);
});

check('the settings page can read what is ready and what is not', () => {
  const info = sandbox.window.mcpParsedInfo();
  assert.ok(info.connectors.length >= 4, 'connectors not parsed: ' + JSON.stringify(info.connectors));
  const names = info.connectors.map((c) => c.name);
  assert.ok(names.some((n) => /gmail/i.test(n)));
  assert.ok(names.some((n) => /notion/i.test(n)));
  assert.equal(info.providers.total, 27, 'expected 27 providers, got ' + info.providers.total);
  assert.match(info.writes, /disabled/);
});

check('writes on shows the write tools when the server lists them', () => {
  const before = M.tools.slice();
  M.tools = before.concat([{ name: 'gmail_send', description: 'send mail', schema: { type: 'object', properties: {} } }]);
  M.writes = false;
  assert.ok(!sandbox.window.activeTools({}).some((t) => t.name === 'mcp_gmail_send'));
  M.writes = true;
  assert.ok(sandbox.window.activeTools({}).some((t) => t.name === 'mcp_gmail_send'));
  M.writes = false;
  M.tools = before;
});

check('a wrong token fails with a clear 401 message', async () => {
  const good = M.url;
  const saved = store.get('maus.mcp.token');
  store.set('maus.mcp.token', 'definitely-not-the-token');
  const ok = await sandbox.window.mcpConnect(true);
  assert.equal(ok, false);
  assert.match(M.error, /401/);
  store.set('maus.mcp.token', saved);
  M.url = good;
  const again = await sandbox.window.mcpConnect(true);
  assert.equal(again, true, 'reconnect failed: ' + M.error);
});

check('the settings subtitle reflects the state', () => {
  assert.match(sandbox.window.mcpSubtitle(), /Connected/);
});

let failed = 0;
for (const { name, fn } of checks) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
