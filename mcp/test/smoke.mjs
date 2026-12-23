#!/usr/bin/env node
// End-to-end check: runs the MCP server over stdio and HTTP against a local mock of
// the provider and connector APIs, so no real key or account is needed.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(here, '..', 'server.js');

const calls = [];

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const mock = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  calls.push(`${req.method} ${url.pathname}`);
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = url.pathname;
    if (p === '/v1/chat/completions') return json(res, 200, { choices: [{ message: { content: 'pong-openai' } }], usage: { total_tokens: 5 } });
    if (p === '/v1/models') return json(res, 200, { data: [{ id: 'mock-gpt' }] });
    if (p === '/anthropic/v1/messages') return json(res, 200, { content: [{ type: 'text', text: 'pong-anthropic' }], usage: { output_tokens: 3 } });
    if (p === '/anthropic/v1/models') return json(res, 200, { data: [{ id: 'mock-claude', display_name: 'Mock Claude' }] });
    if (p === '/gemini/v1beta/models/mock-gemini:generateContent') return json(res, 200, { candidates: [{ content: { parts: [{ text: 'pong-gemini' }] } }] });
    if (p === '/token') return json(res, 200, { access_token: 'mock-access-token', expires_in: 3600 });
    if (p === '/gmail/v1/users/me/messages') return json(res, 200, { messages: [{ id: 'm1' }] });
    if (p === '/gmail/v1/users/me/messages/m1') {
      if (url.searchParams.get('format') === 'full') {
        return json(res, 200, {
          id: 'm1',
          snippet: 'hello there',
          payload: {
            headers: [
              { name: 'From', value: 'Dana <dana@example.com>' },
              { name: 'To', value: 'zaid@example.com' },
              { name: 'Subject', value: 'Invoice 42' },
              { name: 'Date', value: 'Tue, 23 Dec 2026 10:00:00 +0530' },
            ],
            parts: [{ mimeType: 'text/plain', body: { data: Buffer.from('Body of the invoice mail').toString('base64url') } }],
          },
        });
      }
      return json(res, 200, {
        id: 'm1',
        snippet: 'hello there',
        payload: { headers: [{ name: 'From', value: 'Dana <dana@example.com>' }, { name: 'Subject', value: 'Invoice 42' }, { name: 'Date', value: 'Tue, 23 Dec 2026 10:00:00 +0530' }] },
      });
    }
    if (p === '/gmail/v1/users/me/messages/send') return json(res, 200, { id: 'sent1', threadId: 't1' });
    if (p === '/drive/v3/files') return json(res, 200, { files: [{ id: 'f1', name: 'Plan', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-12-20T10:00:00Z', webViewLink: 'https://docs.google.com/document/d/f1' }] });
    if (p === '/drive/v3/files/f1/export') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('Drive doc body');
    }
    if (p === '/drive/v3/files/f1') return json(res, 200, { id: 'f1', name: 'Plan', mimeType: 'application/vnd.google-apps.document' });
    if (p === '/github/user') return json(res, 200, { login: 'zaid-wa-ai-172', name: 'Zaid', public_repos: 7 });
    if (p === '/notion/search') return json(res, 200, { results: [{ object: 'page', id: 'p1', url: 'https://notion.so/p1', properties: { title: { title: [{ plain_text: 'Roadmap' }] } } }] });
    if (p === '/slack/conversations.list') return json(res, 200, { ok: true, channels: [{ id: 'C1', name: 'general', is_private: false, num_members: 3 }] });
    return json(res, 404, { error: `mock has no ${req.method} ${p}` });
  });
});

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function makeConfig(port, writes) {
  return {
    writes,
    local: true,
    defaults: { provider: 'openai', model: 'mock-gpt' },
    providers: {
      openai: { key: 'test-openai', base: `http://127.0.0.1:${port}/v1` },
      anthropic: { key: 'test-anthropic', base: `http://127.0.0.1:${port}/anthropic/v1` },
      gemini: { key: 'test-gemini' },
    },
    connectors: {
      google: { client_id: 'cid', client_secret: 'csec', refresh_token: 'rtok' },
      gmail: { base: `http://127.0.0.1:${port}/gmail/v1/users/me` },
      drive: { base: `http://127.0.0.1:${port}/drive/v3` },
      notion: { token: 'notion-token', base: `http://127.0.0.1:${port}/notion` },
      github: { token: 'gh-token', base: `http://127.0.0.1:${port}/github` },
      slack: { token: 'slack-token', base: `http://127.0.0.1:${port}/slack` },
    },
    http: { token: 'mcp-test-token' },
  };
}

function stdioSession(env) {
  const child = spawn(process.execPath, [serverPath], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const waiting = new Map();
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const resolve = waiting.get(msg.id);
      if (resolve) {
        waiting.delete(msg.id);
        resolve(msg);
      }
    }
  });
  let nextId = 1;
  return {
    child,
    request(method, params) {
      const id = nextId++;
      const payload = { jsonrpc: '2.0', id, method, params };
      return new Promise((resolve, reject) => {
        waiting.set(id, resolve);
        child.stdin.write(JSON.stringify(payload) + '\n');
        setTimeout(() => reject(new Error(`no reply to ${method} within 10s`)), 10000);
      });
    },
    notify(method) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

async function post(url, body, token, accept) {
  const res = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json', accept: accept || 'application/json' }, token ? { authorization: `Bearer ${token}` } : {}),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text };
}

const checks = [];
function check(name, fn) {
  checks.push({ name, fn });
}

const port = await listen(mock);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausvia-mcp-'));
const readConfig = path.join(tmpDir, 'read.json');
const writeConfig = path.join(tmpDir, 'write.json');
fs.writeFileSync(readConfig, JSON.stringify(makeConfig(port, false)));
fs.writeFileSync(writeConfig, JSON.stringify(makeConfig(port, true)));

const stateDir = path.join(tmpDir, 'state');
const baseEnv = { MAUSVIA_STATE_DIR: stateDir, MAUSVIA_CONFIG: readConfig, MAUSVIA_GEMINI_BASE: `http://127.0.0.1:${port}/gemini/v1beta`, MAUSVIA_GOOGLE_TOKEN_URL: `http://127.0.0.1:${port}/token` };

const session = stdioSession(baseEnv);

const init = await session.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
session.notify('notifications/initialized');

check('initialize returns the server identity', () => {
  assert.equal(init.result.serverInfo.name, 'mausvia-mcp');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.capabilities.tools);
});

const listed = await session.request('tools/list', {});
const names = listed.result.tools.map((t) => t.name);
check('tools/list includes model tools and read connectors', () => {
  for (const n of ['list_providers', 'list_models', 'chat', 'connector_status', 'gmail_search', 'gmail_read', 'drive_search', 'drive_read', 'notion_search', 'notion_read_page', 'github_whoami', 'github_list_repos', 'github_read_file', 'slack_list_channels', 'slack_read_history']) {
    assert.ok(names.includes(n), `missing ${n}`);
  }
});
check('write tools are absent while writes are off', () => {
  for (const n of ['gmail_send', 'slack_post_message', 'github_create_issue', 'notion_create_page']) {
    assert.ok(!names.includes(n), `${n} should not be listed`);
  }
});

async function callTool(name, args) {
  const res = await session.request('tools/call', { name, arguments: args || {} });
  return res.result;
}

const providersOut = await callTool('list_providers');
check('list_providers shows key state and default', () => {
  const text = providersOut.content[0].text;
  assert.match(text, /openai \| OpenAI \| Paid \| key set/);
  assert.match(text, /default: openai \/ mock-gpt/);
});

const models = await callTool('list_models', { provider: 'openai' });
check('list_models reads the live list', () => assert.match(models.content[0].text, /mock-gpt/));

const chatOpenai = await callTool('chat', { provider: 'openai', model: 'mock-gpt', prompt: 'ping' });
check('chat works for an OpenAI-compatible provider', () => {
  assert.match(chatOpenai.content[0].text, /pong-openai/);
  assert.match(chatOpenai.content[0].text, /openai\/mock-gpt/);
});

const chatAnthropic = await callTool('chat', { provider: 'anthropic', model: 'mock-claude', prompt: 'ping' });
check('chat works for Anthropic', () => assert.match(chatAnthropic.content[0].text, /pong-anthropic/));

const chatGemini = await callTool('chat', { provider: 'gemini', model: 'mock-gemini', prompt: 'ping' });
check('chat works for Gemini', () => assert.match(chatGemini.content[0].text, /pong-gemini/));

const chatError = await callTool('chat', { provider: 'nope', prompt: 'x' });
check('a bad provider returns a readable error', () => {
  assert.equal(chatError.isError, true);
  assert.match(chatError.content[0].text, /unknown provider/);
});

const gmail = await callTool('gmail_search', { query: 'invoice', max_results: 5 });
check('gmail_search lists messages with headers', () => {
  assert.match(gmail.content[0].text, /m1 \|.*Dana <dana@example.com>.*Invoice 42/);
});

const mail = await callTool('gmail_read', { message_id: 'm1' });
check('gmail_read returns the body', () => {
  assert.match(mail.content[0].text, /Subject: Invoice 42/);
  assert.match(mail.content[0].text, /Body of the invoice mail/);
});

const drive = await callTool('drive_search', { query: 'Plan' });
check('drive_search lists files', () => assert.match(drive.content[0].text, /f1 \|.*Plan/));

const doc = await callTool('drive_read', { file_id: 'f1' });
check('drive_read exports a Google Doc as text', () => assert.match(doc.content[0].text, /Drive doc body/));

const gh = await callTool('github_whoami');
check('github_whoami names the account', () => assert.match(gh.content[0].text, /zaid-wa-ai-172/));

const notion = await callTool('notion_search', { query: 'Road' });
check('notion_search lists pages', () => assert.match(notion.content[0].text, /p1 \| page \| Roadmap/));

const slack = await callTool('slack_list_channels');
check('slack_list_channels lists channels', () => assert.match(slack.content[0].text, /C1 \| public \| #general/));

const status = await callTool('connector_status');
check('connector_status reports readiness', () => {
  const text = status.content[0].text;
  assert.match(text, /gmail \+ drive \| ready/);
  assert.match(text, /writes \| disabled/);
});

const missingKey = await callTool('chat', { provider: 'xai', model: 'grok-4', prompt: 'x' });
check('a provider without a key says what to set', () => {
  assert.equal(missingKey.isError, true);
  assert.match(missingKey.content[0].text, /XAI_API_KEY/);
});

const botCreated = await callTool('bot_create', { id: 'smoke-bot', name: 'Smoke Bot' });
check('bot_create registers a bot', () => assert.match(botCreated.content[0].text, /Created bot smoke-bot/));

const botList = await callTool('bot_list', {});
check('bot_list shows the bot and its own storage', () => {
  const text = botList.content[0].text;
  assert.match(text, /smoke-bot \| Smoke Bot \| browser closed/);
});

const wrote = await callTool('bot_write_file', { bot: 'smoke-bot', path: 'a/b.txt', content: 'hello' });
check('bot_write_file writes inside the bot folder', () => assert.match(wrote.content[0].text, /Wrote 5 bytes/));

const readBack = await callTool('bot_read_file', { bot: 'smoke-bot', path: 'a/b.txt' });
check('bot_read_file reads it back', () => assert.equal(readBack.content[0].text, 'hello'));

const shellOff = await callTool('bot_shell', { bot: 'smoke-bot', command: 'echo hi' });
check('bot_shell is not offered while the shell is off', () => {
  assert.equal(shellOff.isError, true);
  assert.match(shellOff.content[0].text, /unknown tool "bot_shell"/);
});

const computer = await callTool('computer_status', {});
check('computer_status says whether the shell and a sandbox exist', () => {
  const text = computer.content[0].text;
  assert.match(text, /shell: disabled/);
  assert.match(text, /sandbox:/);
});

const browserState = await callTool('browser_status', {});
check('browser_status says plainly when Playwright is missing', () => {
  const text = browserState.content[0].text;
  assert.match(text, /playwright: (installed|NOT installed)/);
});

const unknownBot = await callTool('bot_read_file', { bot: 'nope', path: 'x' });
check('an unknown bot is a readable error', () => {
  assert.equal(unknownBot.isError, true);
  assert.match(unknownBot.content[0].text, /unknown bot/);
});

session.close();

const writeSession = stdioSession({ ...baseEnv, MAUSVIA_CONFIG: writeConfig });
await writeSession.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
const writeList = await writeSession.request('tools/list', {});
const writeNames = writeList.result.tools.map((t) => t.name);
check('write tools appear when writes are enabled', () => {
  for (const n of ['gmail_send', 'slack_post_message', 'github_create_issue', 'notion_create_page']) {
    assert.ok(writeNames.includes(n), `missing ${n}`);
  }
});
const sent = await writeSession.request('tools/call', { name: 'gmail_send', arguments: { to: 'dana@example.com', subject: 'Hi', body: 'Hello' } });
check('gmail_send posts a raw message', () => assert.match(sent.result.content[0].text, /Sent\. id sent1/));
writeSession.close();

// HTTP transport: token required, JSON and SSE replies.
const httpChild = spawn(process.execPath, [serverPath, '--http'], { env: { ...process.env, ...baseEnv, MAUSVIA_MCP_PORT: '8791' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((resolve) => setTimeout(resolve, 700));
const noToken = await post('http://127.0.0.1:8791/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
check('HTTP mode rejects a request without the token', () => assert.equal(noToken.status, 401));
const withToken = await post('http://127.0.0.1:8791/mcp', { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, 'mcp-test-token');
check('HTTP mode answers with the token', () => {
  assert.equal(withToken.status, 200);
  assert.match(withToken.text, /mausvia-mcp/);
});
const sse = await post('http://127.0.0.1:8791/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, 'mcp-test-token', 'application/json, text/event-stream');
check('HTTP mode streams SSE when the client asks', () => {
  assert.equal(sse.status, 200);
  assert.match(sse.text, /^event: message\ndata: /);
});
const health = await fetch('http://127.0.0.1:8791/healthz');
check('healthz reports the tool count', async () => {
  const body = await health.json();
  assert.equal(body.ok, true);
  assert.ok(body.tools > 10);
});
httpChild.kill();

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
mock.close();
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
