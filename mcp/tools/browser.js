'use strict';

const path = require('node:path');
const cfgmod = require('../lib/config');
const bots = require('../lib/bots');
const browser = require('../lib/browser');

async function withPage(args, work) {
  const cfg = cfgmod.load();
  const bot = bots.get(cfg, args.bot);
  const session = await browser.open(bot.id);
  return browser.serialized(session, () => work(session.page, session));
}

async function botList() {
  const cfg = cfgmod.load();
  const open = new Map(browser.status().map((s) => [s.bot, s]));
  const rows = bots.list(cfg).map((bot) => {
    const dirs = bots.dirs(bot.id);
    const live = open.get(bot.id);
    return `${bot.id} | ${bot.name} | ${live ? `browser open on ${live.url || '(blank)'}` : 'browser closed'} | profile ${Math.round(bots.sizeOf(dirs.profile) / 1024)} KB | files ${Math.round(bots.sizeOf(dirs.files) / 1024)} KB`;
  });
  if (!rows.length) return 'No bots yet. Create one with bot_create, or list them under "bots" in config.json.';
  return ['id | name | browser | storage', ...rows].join('\n');
}

async function botCreate(args) {
  const cfg = cfgmod.load();
  const bot = bots.create(cfg, args.id, args.name);
  bots.dirs(bot.id);
  return `Created bot ${bot.id} (${bot.name}). Its browser profile and files are separate from every other bot.`;
}

async function browserOpen(args) {
  const url = String(args.url || '').trim();
  if (!url) throw new Error('url is required');
  if (!/^https?:\/\//i.test(url)) throw new Error('url must start with http:// or https://');
  const text = await withPage(args, async (page) => {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    const status = response ? response.status() : 0;
    const body = await browser.describe(page, Math.min(Number(args.max_chars) || 6000, 20000));
    return `status ${status}\n${body}`;
  });
  return text;
}

async function browserRead(args) {
  return withPage(args, (page) => browser.describe(page, Math.min(Number(args.max_chars) || 8000, 30000)));
}

async function browserClick(args) {
  const selector = args.selector ? String(args.selector) : '';
  const text = args.text ? String(args.text) : '';
  if (!selector && !text) throw new Error('pass selector or text');
  return withPage(args, async (page) => {
    if (selector) await page.click(selector, { timeout: 15000 });
    else await page.getByText(text, { exact: false }).first().click({ timeout: 15000 });
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    return browser.describe(page, Math.min(Number(args.max_chars) || 4000, 20000));
  });
}

async function browserType(args) {
  const selector = args.selector ? String(args.selector) : '';
  const label = args.label ? String(args.label) : '';
  const value = String(args.text === undefined ? '' : args.text);
  if (!selector && !label) throw new Error('pass selector or label');
  return withPage(args, async (page) => {
    const target = selector ? page.locator(selector).first() : page.getByLabel(label, { exact: false }).first();
    await target.fill(value, { timeout: 15000 });
    if (args.submit) {
      await target.press('Enter');
      await page.waitForLoadState('domcontentloaded').catch(() => {});
    }
    return browser.describe(page, Math.min(Number(args.max_chars) || 4000, 20000));
  });
}

async function browserPress(args) {
  const key = String(args.key || '').trim();
  if (!key) throw new Error('key is required, e.g. Enter, Tab, Escape');
  return withPage(args, async (page) => {
    await page.keyboard.press(key);
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    return browser.describe(page, Math.min(Number(args.max_chars) || 4000, 20000));
  });
}

async function browserScreenshot(args) {
  const botId = bots.safeId(args.bot);
  return withPage(args, async (page) => {
    const dirs = bots.dirs(botId);
    const file = path.join(dirs.shots, `${botId}-${Date.now()}.png`);
    await page.screenshot({ path: file, fullPage: args.full_page === true });
    const data = require('node:fs').readFileSync(file).toString('base64');
    return {
      content: [
        { type: 'text', text: `Screenshot of ${botId} at ${page.url()} (saved on the server at ${file})` },
        { type: 'image', data, mimeType: 'image/png' },
      ],
    };
  });
}

async function browserClose(args) {
  const closed = await browser.close(args.bot);
  return closed ? `Closed the browser for ${bots.safeId(args.bot)}. Its cookies and logins stay in its own profile.` : `No browser was open for ${bots.safeId(args.bot)}.`;
}

async function browserStatus() {
  const cfg = cfgmod.load();
  const live = browser.status();
  const lines = [`playwright: ${browser.available() ? 'installed' : 'NOT installed (browser tools are unavailable)'}`];
  for (const bot of bots.list(cfg)) {
    const s = live.find((x) => x.bot === bot.id);
    lines.push(`${bot.id} | ${s ? `open ${s.url || '(blank)'}, idle ${Math.round(s.idle_ms / 1000)}s` : 'closed'}`);
  }
  return lines.join('\n');
}

const botParam = { type: 'string', description: 'Bot id, e.g. maus or nova' };

const TOOLS = [
  {
    name: 'bot_list',
    description: 'List the bots and whether each one has its own browser open.',
    inputSchema: { type: 'object', properties: {} },
    handler: botList,
  },
  {
    name: 'bot_create',
    description: 'Create a bot with its own browser profile, cookies and scratch files. Bots never share storage.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Short id: letters, digits, dash or underscore' }, name: { type: 'string' } },
      required: ['id'],
    },
    handler: botCreate,
  },
  {
    name: 'browser_open',
    description: 'Open a URL in this bot\'s own headless browser (a private profile per bot) and return the page text and links.',
    inputSchema: {
      type: 'object',
      properties: { bot: botParam, url: { type: 'string' }, max_chars: { type: 'integer', description: 'Text cap, default 6000' } },
      required: ['bot', 'url'],
    },
    handler: browserOpen,
  },
  {
    name: 'browser_read',
    description: 'Read the page this bot currently has open: URL, title, visible text and links.',
    inputSchema: {
      type: 'object',
      properties: { bot: botParam, max_chars: { type: 'integer', description: 'Text cap, default 8000' } },
      required: ['bot'],
    },
    handler: browserRead,
  },
  {
    name: 'browser_click',
    description: 'Click in this bot\'s browser by CSS selector or by visible text, then return the new page.',
    inputSchema: {
      type: 'object',
      properties: { bot: botParam, selector: { type: 'string' }, text: { type: 'string', description: 'Visible text to click' } },
      required: ['bot'],
    },
    handler: browserClick,
  },
  {
    name: 'browser_type',
    description: 'Type into a field in this bot\'s browser, found by CSS selector or by its label. submit presses Enter.',
    inputSchema: {
      type: 'object',
      properties: {
        bot: botParam,
        selector: { type: 'string' },
        label: { type: 'string', description: 'Field label or placeholder' },
        text: { type: 'string' },
        submit: { type: 'boolean' },
      },
      required: ['bot', 'text'],
    },
    handler: browserType,
  },
  {
    name: 'browser_press',
    description: 'Press a key in this bot\'s browser (Enter, Tab, Escape, PageDown...).',
    inputSchema: {
      type: 'object',
      properties: { bot: botParam, key: { type: 'string' } },
      required: ['bot', 'key'],
    },
    handler: browserPress,
  },
  {
    name: 'browser_screenshot',
    description: 'Take a screenshot of this bot\'s page and return it as an image.',
    inputSchema: {
      type: 'object',
      properties: { bot: botParam, full_page: { type: 'boolean' } },
      required: ['bot'],
    },
    handler: browserScreenshot,
  },
  {
    name: 'browser_close',
    description: 'Close this bot\'s browser. Its profile, cookies and logins stay on disk for next time.',
    inputSchema: { type: 'object', properties: { bot: botParam }, required: ['bot'] },
    handler: browserClose,
  },
  {
    name: 'browser_status',
    description: 'Show whether Playwright is installed and which bots have a browser open.',
    inputSchema: { type: 'object', properties: {} },
    handler: browserStatus,
  },
];

module.exports = { TOOLS };
