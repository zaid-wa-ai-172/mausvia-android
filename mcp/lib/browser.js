'use strict';

const fs = require('node:fs');
const path = require('node:path');
const bots = require('./bots');

let playwright = null;
let loadError = null;
let loaded = false;

function load() {
  if (loaded) return playwright;
  loaded = true;
  try {
    playwright = require('playwright');
  } catch (err) {
    loadError = err.message;
    playwright = null;
  }
  return playwright;
}

function available() {
  return Boolean(load());
}

function unavailableMessage() {
  load();
  return [
    'The browser tools need Playwright, which is not installed in this checkout.',
    'Install it once with:  cd mcp && npm i playwright && npx playwright install chromium',
    `(${loadError || 'module not found'})`,
  ].join('\n');
}

const sessions = new Map();
const IDLE_MS = Number(process.env.MAUSVIA_BROWSER_IDLE_MS || 10 * 60 * 1000);

function settings() {
  const cfg = require('./config').load();
  const browser = cfg.browser && typeof cfg.browser === 'object' ? cfg.browser : {};
  return {
    headless: browser.headless !== false,
    channel: String(browser.channel || process.env.MAUSVIA_BROWSER_CHANNEL || ''),
    width: Number(browser.width) || 1280,
    height: Number(browser.height) || 800,
    timeoutMs: Number(browser.timeout_ms) || 30000,
    noSandbox: browser.no_sandbox === true || process.env.MAUSVIA_BROWSER_NO_SANDBOX === '1',
  };
}

async function open(id) {
  const pw = load();
  if (!pw) throw new Error(unavailableMessage());
  const botId = bots.safeId(id);
  const existing = sessions.get(botId);
  if (existing && existing.context) {
    existing.lastUsed = Date.now();
    return existing;
  }
  const { profile } = bots.dirs(botId);
  const opts = settings();
  const launch = {
    headless: opts.headless,
    viewport: { width: opts.width, height: opts.height },
    acceptDownloads: false,
    args: ['--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage'],
  };
  if (opts.noSandbox) launch.args.push('--no-sandbox', '--disable-setuid-sandbox');
  if (opts.channel) launch.channel = opts.channel;
  let context;
  try {
    context = await pw.chromium.launchPersistentContext(profile, launch);
  } catch (err) {
    if (opts.channel) {
      delete launch.channel;
      context = await pw.chromium.launchPersistentContext(profile, launch);
    } else {
      throw new Error(`could not start a browser for ${botId}: ${err.message}`);
    }
  }
  const pages = context.pages();
  const page = pages.length ? pages[0] : await context.newPage();
  page.setDefaultTimeout(opts.timeoutMs);
  const session = { botId, context, page, lastUsed: Date.now(), timer: null, queue: Promise.resolve() };
  const arm = () => {
    if (session.timer) clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      close(botId).catch(() => {});
    }, IDLE_MS);
    if (session.timer.unref) session.timer.unref();
  };
  arm();
  session.arm = arm;
  sessions.set(botId, session);
  return session;
}

function sessionOf(id) {
  const botId = bots.safeId(id);
  const session = sessions.get(botId);
  if (!session) throw new Error(`no browser is open for "${botId}". Call browser_open first.`);
  session.lastUsed = Date.now();
  if (session.arm) session.arm();
  return session;
}

function serialized(session, work) {
  const run = session.queue.then(work, work);
  session.queue = run.catch(() => {});
  return run;
}

async function close(id) {
  const botId = bots.safeId(id);
  const session = sessions.get(botId);
  if (!session) return false;
  sessions.delete(botId);
  if (session.timer) clearTimeout(session.timer);
  try {
    await session.context.close();
  } catch {
    /* already gone */
  }
  return true;
}

async function closeAll() {
  await Promise.all([...sessions.keys()].map((id) => close(id)));
}

function status() {
  return [...sessions.values()].map((s) => ({
    bot: s.botId,
    url: s.page ? s.page.url() : '',
    idle_ms: Date.now() - s.lastUsed,
  }));
}

function cleanText(value, limit) {
  const text = String(value || '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > limit ? text.slice(0, limit) + '\n\n[cut at ' + limit + ' characters]' : text;
}

async function describe(page, maxChars) {
  const title = await page.title().catch(() => '');
  const url = page.url();
  const text = await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
  const links = await page
    .evaluate(() =>
      [...document.querySelectorAll('a[href]')]
        .map((a) => ({ text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 80), href: a.href }))
        .filter((l) => l.text && l.href && !l.href.startsWith('javascript:'))
        .slice(0, 40)
    )
    .catch(() => []);
  const lines = [`URL: ${url}`, `Title: ${title || '(none)'}`, '', cleanText(text, maxChars)];
  if (links.length) lines.push('', 'Links:', ...links.map((l) => `- ${l.text} -> ${l.href}`));
  return lines.join('\n');
}

module.exports = { available, unavailableMessage, open, sessionOf, serialized, close, closeAll, status, describe, settings };
