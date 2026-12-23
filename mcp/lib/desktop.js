'use strict';

const path = require('node:path');
const cfgmod = require('./config');
const bots = require('./bots');
const runtime = require('./runtime');

const sessions = new Map();

function nameFor(id) {
  return `mausvia-bot-${bots.safeId(id)}`;
}

function ensureRuntime() {
  const rt = runtime.detect();
  if (!rt.available) throw new Error(rt.error);
  return rt;
}

function imageReady(rt, settings) {
  const res = runtime.run(rt.name, ['image', 'inspect', settings.image], { allowFailure: true, timeoutMs: 20000 });
  if (res.status === 0) return true;
  throw new Error(
    [
      `The desktop image "${settings.image}" is not built yet. Build it once:`,
      `  ${rt.name} build -t ${settings.image} ${path.join(__dirname, '..', 'desktop')}`,
      'The first build downloads a Debian base image and takes a few minutes.',
    ].join('\n')
  );
}

function containerState(rt, name) {
  const res = runtime.run(rt.name, ['inspect', '--format', '{{.State.Running}}', name], { allowFailure: true, timeoutMs: 20000 });
  if (res.status !== 0) return { exists: false, running: false };
  return { exists: true, running: String(res.stdout).trim() === 'true' };
}

function runningNames(rt) {
  const res = runtime.run(rt.name, ['ps', '--filter', 'label=mausvia.bot', '--filter', 'status=running', '--format', '{{.Names}}'], { allowFailure: true, timeoutMs: 20000 });
  if (res.status !== 0) return [];
  return String(res.stdout).split('\n').map((l) => l.trim()).filter(Boolean);
}

function port(rt, name, containerPort) {
  const res = runtime.run(rt.name, ['port', name, containerPort], { allowFailure: true, timeoutMs: 20000 });
  if (res.status !== 0) return 0;
  const line = String(res.stdout).trim().split('\n')[0] || '';
  const at = line.lastIndexOf(':');
  return at > 0 ? Number(line.slice(at + 1)) || 0 : 0;
}

function arm(session, settings, botId) {
  const clear = () => {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    if (session.lifeTimer) clearTimeout(session.lifeTimer);
  };
  clear();
  const idleMs = Number(process.env.MAUSVIA_DESKTOP_IDLE_MS) || settings.idleMinutes * 60000;
  const lifeMs = Number(process.env.MAUSVIA_DESKTOP_LIFETIME_MS) || settings.maxLifetimeMinutes * 60000;
  session.idleTimer = setTimeout(() => {
    try {
      stop(botId, `idle for ${Math.round(idleMs / 1000)} s`);
    } catch {
      sessions.delete(botId);
    }
  }, idleMs);
  session.lifeTimer = setTimeout(() => {
    try {
      stop(botId, `hit the ${Math.round(lifeMs / 60000)} minute lifetime cap`);
    } catch {
      sessions.delete(botId);
    }
  }, lifeMs);
  if (session.idleTimer.unref) session.idleTimer.unref();
  if (session.lifeTimer.unref) session.lifeTimer.unref();
}

function touch(botId) {
  const session = sessions.get(bots.safeId(botId));
  if (!session) return null;
  const settings = runtime.computerConfig();
  arm(session, settings, session.botId);
  session.lastUsed = Date.now();
  return session;
}

function start(id) {
  const settings = runtime.computerConfig();
  const botId = bots.safeId(id);
  const existing = sessions.get(botId);
  if (existing) {
    touch(botId);
    return describe(existing);
  }
  const rt = ensureRuntime();
  imageReady(rt, settings);
  const running = runningNames(rt);
  const name = nameFor(botId);
  if (!running.includes(name) && running.length >= settings.maxInstances) {
    throw new Error(`Already running ${running.length} desktops (cap is ${settings.maxInstances}): ${running.join(', ')}. Stop one with desktop_stop, or raise computer.desktop.max_instances.`);
  }
  const dirs = bots.dirs(botId);
  const state = containerState(rt, name);
  if (state.exists) {
    runtime.run(rt.name, ['start', name], { timeoutMs: 60000 });
  } else {
    runtime.run(
      rt.name,
      [
        'run', '-d',
        '--name', name,
        '--label', 'mausvia.bot=' + botId,
        '--memory', settings.memoryGb + 'g',
        '--memory-swap', settings.memoryGb + 'g',
        '--cpus', String(settings.cpus),
        '--pids-limit', String(settings.pidsLimit),
        '--security-opt', 'no-new-privileges',
        '-p', '127.0.0.1::5900',
        '-p', '127.0.0.1::9222',
        '-v', `mausvia-bot-${botId}:/home/bot`,
        '-v', `${dirs.files}:/work`,
        settings.image,
      ],
      { timeoutMs: 120000 }
    );
  }
  const session = {
    botId,
    name,
    startedAt: Date.now(),
    lastUsed: Date.now(),
    vncPort: port(rt, name, '5900/tcp'),
    cdpPort: port(rt, name, '9222/tcp'),
    runtime: rt.name,
  };
  arm(session, settings, botId);
  sessions.set(botId, session);
  return describe(session);
}

function describe(session) {
  return {
    bot: session.botId,
    container: session.name,
    runtime: session.runtime,
    vnc: session.vncPort ? `vnc://127.0.0.1:${session.vncPort}` : '',
    cdp: session.cdpPort ? `http://127.0.0.1:${session.cdpPort}` : '',
    uptime_s: Math.round((Date.now() - session.startedAt) / 1000),
  };
}

function stop(id, reason) {
  const botId = bots.safeId(id);
  const session = sessions.get(botId);
  const rt = runtime.detect();
  if (!rt.available) throw new Error(rt.error);
  if (session) {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    if (session.lifeTimer) clearTimeout(session.lifeTimer);
    sessions.delete(botId);
  }
  const name = nameFor(botId);
  const state = containerState(rt, name);
  if (!state.exists) return { stopped: false, reason: 'no container for that bot' };
  if (state.running) runtime.run(rt.name, ['stop', '-t', '5', name], { timeoutMs: 60000 });
  return { stopped: true, reason: reason || 'requested' };
}

function requireSession(id) {
  const botId = bots.safeId(id);
  const session = sessions.get(botId) || (start(botId), sessions.get(botId));
  touch(botId);
  return session;
}

function screenshot(id) {
  const session = requireSession(id);
  const rt = ensureRuntime();
  runtime.run(rt.name, ['exec', session.name, 'sh', '-lc', 'DISPLAY=:99 scrot -o /tmp/maus-shot.png'], { timeoutMs: 30000 });
  const res = runtime.run(rt.name, ['exec', session.name, 'cat', '/tmp/maus-shot.png'], { binary: true, timeoutMs: 30000 });
  if (!res.stdout || !res.stdout.length) throw new Error('the desktop returned an empty screenshot');
  return res.stdout.toString('base64');
}

function execIn(id, command, timeoutS) {
  const session = requireSession(id);
  const rt = ensureRuntime();
  const timeoutMs = Math.min(Math.max(Number(timeoutS) * 1000 || 30000, 1000), 300000);
  const res = runtime.run(rt.name, ['exec', session.name, 'sh', '-lc', command], { allowFailure: true, timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  const out = String(res.stdout || '').slice(0, 20000);
  const err = String(res.stderr || '').slice(0, 8000);
  const parts = [`exit ${res.status}`];
  if (out.trim()) parts.push('stdout:\n' + out.trim());
  if (err.trim()) parts.push('stderr:\n' + err.trim());
  if (!out.trim() && !err.trim()) parts.push('(no output)');
  return parts.join('\n');
}

async function openUrl(id, url) {
  const session = requireSession(id);
  if (!session.cdpPort) throw new Error('this desktop has no DevTools port; start it again with desktop_start');
  const target = `http://127.0.0.1:${session.cdpPort}/json/new?${encodeURIComponent(url)}`;
  const res = await fetch(target, { method: 'PUT' }).catch(() => null);
  if (!res || !res.ok) {
    const retry = await fetch(target, { method: 'GET' }).catch(() => null);
    if (!retry || !retry.ok) throw new Error('the browser inside the desktop did not accept the URL (is Chromium still running in the container?)');
  }
  return `Opened ${url} in the desktop's Chromium (DevTools on ${session.cdp})`;
}

async function readPage(id, maxChars) {
  const session = requireSession(id);
  let playwright;
  try {
    playwright = require('playwright');
  } catch {
    throw new Error('reading the desktop browser as text needs Playwright: cd mcp && npm i playwright. Without it, use desktop_screenshot.');
  }
  const browser = await playwright.chromium.connectOverCDP(`http://127.0.0.1:${session.cdpPort}`);
  try {
    const contexts = browser.contexts();
    const pages = contexts.flatMap((c) => c.pages());
    const page = pages[pages.length - 1];
    if (!page) throw new Error('the desktop browser has no page open');
    const title = await page.title().catch(() => '');
    const text = await page.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
    const limit = Math.min(Number(maxChars) || 8000, 30000);
    const body = String(text).replace(/\n{3,}/g, '\n\n').trim();
    return `URL: ${page.url()}\nTitle: ${title}\n\n${body.slice(0, limit)}`;
  } finally {
    await browser.close().catch(() => {});
  }
}

function status() {
  const settings = runtime.computerConfig();
  const rt = runtime.detect();
  const lines = [
    `backend: local VM (container desktop) ${settings.enabled ? 'enabled' : 'disabled (set "computer": {"desktop": true})'}`,
    `runtime: ${rt.available ? `${rt.name} (${rt.version})` : 'not found'}`,
    `image: ${settings.image}`,
    `limits: ${settings.memoryGb} GB memory, ${settings.cpus} CPU, ${settings.pidsLimit} pids, ${settings.maxInstances} desktops max, idle stop ${settings.idleMinutes} min, lifetime cap ${settings.maxLifetimeMinutes} min`,
  ];
  if (!rt.available) {
    lines.push('', rt.error);
    return lines.join('\n');
  }
  const running = runningNames(rt);
  lines.push(`running: ${running.length ? running.join(', ') : '(none)'}`);
  for (const bot of bots.list(cfgmod.load())) {
    const session = sessions.get(bot.id);
    const state = containerState(rt, nameFor(bot.id));
    lines.push(`${bot.id} | ${state.exists ? (state.running ? 'running' : 'stopped') : 'no container yet'}${session ? ` | vnc://127.0.0.1:${session.vncPort} | started ${Math.round((Date.now() - session.startedAt) / 60000)} min ago` : ''}`);
  }
  return lines.join('\n');
}

module.exports = { start, stop, screenshot, execIn, openUrl, readPage, status, nameFor, sessions };
