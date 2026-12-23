'use strict';

const cfgmod = require('../lib/config');
const bots = require('../lib/bots');
const desktop = require('../lib/desktop');
const runtime = require('../lib/runtime');

const botParam = { type: 'string', description: 'Bot id' };

const TOOLS = [
  {
    name: 'desktop_status',
    description: 'Show the computer backends: the local container desktop (Docker or Podman), its image, limits, and which bots have a desktop running.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => desktop.status(),
  },
  {
    name: 'desktop_start',
    description: 'Start this bot\'s own containerised Linux desktop: its own filesystem, its own browser, a virtual screen you can open over VNC. Needs Docker or Podman on the machine running the server.',
    inputSchema: { type: 'object', properties: { bot: botParam }, required: ['bot'] },
    handler: async (args) => {
      bots.get(cfgmod.load(), args.bot);
      const info = desktop.start(args.bot);
      return [
        `Desktop for ${info.bot} is running in container ${info.container} (${info.runtime}).`,
        info.vnc ? `Take it over with a VNC viewer: ${info.vnc}` : 'No VNC port was published.',
        info.cdp ? `Its browser DevTools endpoint: ${info.cdp}` : '',
        'The screen, its files and its browser cookies belong to this bot only.',
      ].filter(Boolean).join('\n');
    },
  },
  {
    name: 'desktop_stop',
    description: 'Stop this bot\'s desktop container. Its files and browser profile stay on disk for next time.',
    inputSchema: { type: 'object', properties: { bot: botParam }, required: ['bot'] },
    handler: async (args) => {
      bots.get(cfgmod.load(), args.bot);
      const res = desktop.stop(args.bot, 'requested');
      return res.stopped ? `Stopped the desktop for ${bots.safeId(args.bot)}.` : `Nothing to stop for ${bots.safeId(args.bot)}: ${res.reason}.`;
    },
  },
  {
    name: 'desktop_screenshot',
    description: 'Take a screenshot of this bot\'s desktop screen and return it as an image.',
    inputSchema: { type: 'object', properties: { bot: botParam }, required: ['bot'] },
    handler: async (args) => {
      bots.get(cfgmod.load(), args.bot);
      const data = desktop.screenshot(args.bot);
      return {
        content: [
          { type: 'text', text: `Screen of ${bots.safeId(args.bot)}'s desktop` },
          { type: 'image', data, mimeType: 'image/png' },
        ],
      };
    },
  },
  {
    name: 'desktop_exec',
    description: 'Run a shell command inside this bot\'s desktop container (not on your host). Output is capped.',
    inputSchema: {
      type: 'object',
      properties: {
        bot: botParam,
        command: { type: 'string' },
        timeout_s: { type: 'integer', description: 'Seconds, default 30, max 300' },
      },
      required: ['bot', 'command'],
    },
    handler: async (args) => {
      bots.get(cfgmod.load(), args.bot);
      return desktop.execIn(args.bot, args.command, args.timeout_s);
    },
  },
  {
    name: 'desktop_open_url',
    description: 'Open a URL in the browser running inside this bot\'s desktop, so it shows on the desktop screen.',
    inputSchema: {
      type: 'object',
      properties: { bot: botParam, url: { type: 'string' } },
      required: ['bot', 'url'],
    },
    handler: async (args) => {
      bots.get(cfgmod.load(), args.bot);
      const url = String(args.url || '').trim();
      if (!/^https?:\/\//i.test(url)) throw new Error('url must start with http:// or https://');
      return desktop.openUrl(args.bot, url);
    },
  },
  {
    name: 'desktop_read_page',
    description: 'Read the page open in this bot\'s desktop browser as text. Needs Playwright for the DevTools connection.',
    inputSchema: {
      type: 'object',
      properties: { bot: botParam, max_chars: { type: 'integer' } },
      required: ['bot'],
    },
    handler: async (args) => {
      bots.get(cfgmod.load(), args.bot);
      return desktop.readPage(args.bot, args.max_chars);
    },
  },
];

module.exports = { TOOLS, desktopEnabled: () => runtime.computerConfig().enabled };
