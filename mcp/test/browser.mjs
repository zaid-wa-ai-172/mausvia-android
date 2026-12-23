#!/usr/bin/env node
// Checks the per-bot browser and the per-bot computer: isolation between bots,
// screenshots, the scratch folder and the opt-in shell.
// Needs Playwright and a Chrome/Chromium build:
//   cd mcp && npm i playwright && npx playwright install chromium
// In a container without a Chromium download, point it at an installed Chrome:
//   MAUSVIA_BROWSER_CHANNEL=chrome MAUSVIA_BROWSER_NO_SANDBOX=1 node mcp/test/browser.mjs

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(here, '..', 'server.js');

const page = `<!doctype html><meta charset="utf-8"><title>bot page</title>
<body>
<h1>Bot page</h1>
<div id="cookie"></div>
<div id="ls"></div>
<button id="go" onclick="document.getElementById('clicked').textContent='clicked'">Press me</button>
<div id="clicked"></div>
<script>
  const p = new URLSearchParams(location.search);
  if (p.get('name')) { localStorage.setItem('who', p.get('name')); }
  const c = document.cookie || '(none)';
  document.getElementById('cookie').textContent = 'cookie=' + (c || '(none)');
  document.getElementById('ls').textContent = 'ls=' + (localStorage.getItem('who') || '(none)');
</script>
</body>`;

const site = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const name = url.searchParams.get('name');
  const headers = { 'content-type': 'text/html; charset=utf-8' };
  if (name) headers['set-cookie'] = `bot=${name}; Path=/`;
  res.writeHead(200, headers);
  res.end(page);
});

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const port = await listen(site);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mausvia-browser-'));
const stateDir = path.join(tmp, 'state');
const configPath = path.join(tmp, 'config.json');
fs.writeFileSync(
  configPath,
  JSON.stringify({
    local: true,
    bots: [{ id: 'alpha', name: 'Alpha' }],
    browser: { headless: true, channel: process.env.MAUSVIA_BROWSER_CHANNEL || '', no_sandbox: process.env.MAUSVIA_BROWSER_NO_SANDBOX === '1' },
    shell: true,
    computer: { shell: true, timeout_ms: 20000 },
  })
);

const env = {
  ...process.env,
  MAUSVIA_CONFIG: configPath,
  MAUSVIA_STATE_DIR: stateDir,
};

function session() {
  const child = spawn(process.execPath, [serverPath], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const waiting = new Map();
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));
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
    stderrText: () => stderr,
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        waiting.set(id, resolve);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        setTimeout(() => reject(new Error(`no reply to ${method}`)), 90000);
      });
    },
    async call(name, args) {
      const res = await this.request('tools/call', { name, arguments: args || {} });
      return res.result;
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

const s = session();
await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'browser-test', version: '1' } });
s.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

const tools = (await s.request('tools/list', {})).result.tools.map((t) => t.name);
const hasPlaywright = tools.includes('browser_open');

const checks = [];
const check = (name, fn) => checks.push({ name, fn });

check('the tool list includes the bot and computer tools', () => {
  for (const n of ['bot_list', 'bot_create', 'browser_status', 'computer_status', 'bot_write_file']) {
    assert.ok(tools.includes(n), `missing ${n}`);
  }
});

if (!hasPlaywright) {
  console.log('SKIP the browser checks: Playwright is not installed in this checkout');
  console.log('tools:', tools.join(', '));
  process.exit(0);
}

const created = await s.call('bot_create', { id: 'beta', name: 'Beta' });
check('bot_create makes a second bot', () => assert.match(created.content[0].text, /Created bot beta/));

const openAlpha = await s.call('browser_open', { bot: 'alpha', url: `http://127.0.0.1:${port}/?name=alpha` });
check('a bot opens a page in its own browser', () => assert.match(openAlpha.content[0].text, /status 200/));

const alphaRead = await s.call('browser_open', { bot: 'alpha', url: `http://127.0.0.1:${port}/` });
check('the first bot sees its own cookie and local storage', () => {
  const text = alphaRead.content[0].text;
  assert.match(text, /cookie=bot=alpha/);
  assert.match(text, /ls=alpha/);
});

const betaRead = await s.call('browser_open', { bot: 'beta', url: `http://127.0.0.1:${port}/` });
check('the second bot sees none of the first bot\'s cookie or storage', () => {
  const text = betaRead.content[0].text;
  assert.match(text, /cookie=\(none\)/);
  assert.match(text, /ls=\(none\)/);
});

const click = await s.call('browser_click', { bot: 'alpha', text: 'Press me' });
check('click by visible text works', () => assert.match(click.content[0].text, /clicked/));

const shot = await s.call('browser_screenshot', { bot: 'alpha' });
check('a screenshot comes back as an image', () => {
  const image = shot.content.find((c) => c.type === 'image');
  assert.ok(image, 'no image content');
  assert.equal(image.mimeType, 'image/png');
  assert.ok(image.data.length > 2000, 'image looks empty');
});

const wrote = await s.call('bot_write_file', { bot: 'alpha', path: 'notes/todo.txt', content: 'buy milk' });
check('a bot can write into its own folder', () => assert.match(wrote.content[0].text, /Wrote 8 bytes/));

const listing = await s.call('bot_list_files', { bot: 'alpha', path: 'notes' });
check('the listing shows the file', () => assert.match(listing.content[0].text, /todo\.txt/));

const read = await s.call('bot_read_file', { bot: 'alpha', path: 'notes/todo.txt' });
check('the file reads back', () => assert.equal(read.content[0].text, 'buy milk'));

const escape = await s.call('bot_write_file', { bot: 'alpha', path: '../../escape.txt', content: 'x' });
check('a path outside the bot folder is refused', () => {
  assert.equal(escape.isError, true);
  assert.match(escape.content[0].text, /escapes the bot/);
});

const shell = await s.call('bot_shell', { bot: 'alpha', command: 'echo hello > made.txt && pwd' });
check('the shell runs inside the bot folder', () => {
  const text = shell.content[0].text;
  assert.match(text, /exit 0/);
  assert.match(text, /\/work|bots\/alpha\/files/);
});

const afterShell = await s.call('bot_list_files', { bot: 'alpha' });
check('the shell wrote into the bot folder', () => assert.match(afterShell.content[0].text, /made\.txt/));

const status = await s.call('computer_status', {});
check('computer_status explains what this machine can do', () => {
  const text = status.content[0].text;
  assert.match(text, /shell: enabled/);
  assert.match(text, /sandbox:/);
});

const close = await s.call('browser_close', { bot: 'alpha' });
check('closing the browser works', () => assert.match(close.content[0].text, /Closed the browser for alpha/));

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
s.close();
site.close();
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
