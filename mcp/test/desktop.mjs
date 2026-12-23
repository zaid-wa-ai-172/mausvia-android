#!/usr/bin/env node
// Checks the local VM backend (a per-bot container desktop) without Docker:
// a fake docker binary stands in for the runtime, records every call and keeps
// container state, so the server's own lifecycle, caps and parsing are exercised.
// The image itself is NOT built or booted here; that needs a real runtime.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(here, '..', 'server.js');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mausvia-desktop-'));
const binDir = path.join(tmp, 'bin');
const stateDir = path.join(tmp, 'docker-state');
const logFile = path.join(tmp, 'docker.log');
fs.mkdirSync(binDir, { recursive: true });
fs.mkdirSync(stateDir, { recursive: true });

const shim = `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(here, 'fake-docker.cjs'))} "$@"\n`;
fs.writeFileSync(path.join(binDir, 'docker'), shim, { mode: 0o755 });

const configPath = path.join(tmp, 'config.json');
fs.writeFileSync(
  configPath,
  JSON.stringify({
    local: true,
    bots: [{ id: 'alpha' }, { id: 'beta' }, { id: 'gamma' }],
    computer: { desktop: { enabled: true, max_instances: 2, memory_gb: 4, cpus: 2, pids_limit: 512, idle_minutes: 15 } },
  })
);

const env = {
  ...process.env,
  PATH: `${binDir}:${process.env.PATH}`,
  MAUSVIA_CONFIG: configPath,
  MAUSVIA_STATE_DIR: path.join(tmp, 'state'),
  FAKE_DOCKER_LOG: logFile,
  FAKE_DOCKER_STATE: stateDir,
  MAUSVIA_DESKTOP_IDLE_MS: '4000',
};

function session(extraEnv) {
  const child = spawn(process.execPath, [serverPath], { env: { ...env, ...(extraEnv || {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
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
        setTimeout(() => reject(new Error(`no reply to ${method} ${JSON.stringify(params || {}).slice(0, 120)}`)), 15000);
      });
    },
    async call(name, args) {
      try {
        const res = await this.request('tools/call', { name, arguments: args || {} });
        return res.result;
      } catch (err) {
        throw new Error(`${name}: ${err.message}\nserver stderr:\n${stderr}`);
      }
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

const dockerCalls = () => fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

const checks = [];
const check = (name, fn) => checks.push({ name, fn });

const s = session();
await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'desktop-test', version: '1' } });
s.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

const tools = (await s.request('tools/list', {})).result.tools.map((t) => t.name);
check('the desktop tools are listed when the backend is enabled', () => {
  for (const n of ['desktop_status', 'desktop_start', 'desktop_stop', 'desktop_screenshot', 'desktop_exec', 'desktop_open_url', 'desktop_read_page']) {
    assert.ok(tools.includes(n), `missing ${n}`);
  }
});

const status = await s.call('desktop_status', {});
check('desktop_status reports the runtime, image and limits', () => {
  const text = status.content[0].text;
  assert.match(text, /runtime: docker \(Docker version 27\.0\.0-fake\)/);
  assert.match(text, /4 GB memory, 2 CPU, 512 pids, 2 desktops max/);
});

const started = await s.call('desktop_start', { bot: 'alpha' });
check('desktop_start brings up a container with a VNC screen', () => {
  const text = started.content[0].text;
  assert.match(text, /Desktop for alpha is running in container mausvia-bot-alpha/);
  assert.match(text, /vnc:\/\/127\.0\.0\.1:49153/);
});

check('the container is created with the memory, CPU and pid caps and a per-bot label', () => {
  const run = dockerCalls().find((c) => c[0] === 'run');
  assert.ok(run, 'no docker run call');
  const joined = run.join(' ');
  assert.match(joined, /--name mausvia-bot-alpha/);
  assert.match(joined, /--label mausvia\.bot=alpha/);
  assert.match(joined, /--memory 4g/);
  assert.match(joined, /--memory-swap 4g/);
  assert.match(joined, /--cpus 2/);
  assert.match(joined, /--pids-limit 512/);
  assert.match(joined, /--security-opt no-new-privileges/);
  assert.match(joined, /-p 127\.0\.0\.1::5900/);
  assert.match(joined, /-p 127\.0\.0\.1::9222/);
  assert.match(joined, /mausvia-desktop:latest/);
});

const shot = await s.call('desktop_screenshot', { bot: 'alpha' });
check('desktop_screenshot returns the screen as a PNG image', () => {
  const image = shot.content.find((c) => c.type === 'image');
  assert.ok(image, 'no image content');
  assert.equal(image.mimeType, 'image/png');
  assert.equal(image.data, PNG);
});

const ran = await s.call('desktop_exec', { bot: 'alpha', command: 'ls /home/bot' });
check('desktop_exec runs inside the container', () => {
  const text = ran.content[0].text;
  assert.match(text, /exit 0/);
  assert.match(text, /exec ok/);
  const exec = dockerCalls().filter((c) => c[0] === 'exec').map((c) => c.join(' '));
  assert.ok(exec.some((c) => c.includes('sh -lc ls /home/bot')), 'exec did not carry the command');
});

await s.call('desktop_start', { bot: 'beta' });
const over = await s.call('desktop_start', { bot: 'gamma' });
check('a third desktop is refused by the cap', () => {
  assert.equal(over.isError, true);
  assert.match(over.content[0].text, /cap is 2/);
});

const stopped = await s.call('desktop_stop', { bot: 'alpha' });
check('desktop_stop stops the container', () => {
  assert.match(stopped.content[0].text, /Stopped the desktop for alpha/);
  assert.ok(dockerCalls().some((c) => c[0] === 'stop' && c.includes('mausvia-bot-alpha')), 'no docker stop call');
});

// idle stop
await new Promise((r) => setTimeout(r, 5200));
const afterIdle = await s.call('desktop_status', {});
check('a desktop stops itself after the idle timeout', () => {
  const text = afterIdle.content[0].text;
  assert.match(text, /beta \| stopped/);
});
s.close();

// image missing
const noImage = session({ FAKE_NO_IMAGE: '1' });
await noImage.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'desktop-test', version: '1' } });
const missing = await noImage.call('desktop_start', { bot: 'alpha' });
check('a missing image gives the exact build command', () => {
  assert.equal(missing.isError, true);
  const text = missing.content[0].text;
  assert.match(text, /is not built yet/);
  assert.match(text, /docker build -t mausvia-desktop:latest/);
});
noImage.close();

// no runtime at all
const noRuntime = session({ PATH: '/usr/bin:/bin' });
await noRuntime.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'desktop-test', version: '1' } });
const refused = await noRuntime.call('desktop_start', { bot: 'alpha' });
check('without Docker or Podman the tool refuses with a clear message', () => {
  assert.equal(refused.isError, true);
  const text = refused.content[0].text;
  assert.match(text, /No container runtime found/);
  assert.match(text, /Install Docker Engine\/Desktop or Podman/);
});
noRuntime.close();

// backend off by default
const offConfig = path.join(tmp, 'off.json');
fs.writeFileSync(offConfig, JSON.stringify({ local: true, bots: [{ id: 'alpha' }] }));
const off = session({ MAUSVIA_CONFIG: offConfig });
await off.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'desktop-test', version: '1' } });
const offTools = (await off.request('tools/list', {})).result.tools.map((t) => t.name);
const offStatus = await off.call('desktop_status', {});
check('the backend is off by default but still reports itself', () => {
  assert.ok(offTools.includes('desktop_status'), 'desktop_status should always be listed');
  assert.ok(!offTools.includes('desktop_start'), 'desktop_start should need the opt-in');
  assert.match(offStatus.content[0].text, /disabled \(set "computer": \{"desktop": true\}\)/);
});
off.close();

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
