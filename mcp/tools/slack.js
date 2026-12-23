'use strict';

const { request, form } = require('../lib/http');
const cfgmod = require('../lib/config');

const API = 'https://slack.com/api';

function setup(cfg) {
  const c = cfgmod.connector(cfg, 'slack');
  const token = (process.env.SLACK_BOT_TOKEN || c.token || '').trim();
  if (!token) throw new Error('Slack is not set up yet (missing SLACK_BOT_TOKEN). Create a Slack app with a bot token (scopes: channels:read, groups:read, chat:write, users:read) and put it in config.json.');
  return { base: cfgmod.connectorBase(cfg, 'slack', API), token };
}

async function call(cfg, method, fields) {
  const s = setup(cfg);
  const res = await request(`${s.base}/${method}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: form(fields || {}),
  });
  if (!res.ok) throw new Error(`Slack ${method} failed: ${res.error || 'unknown error'}`);
  return res;
}

async function listChannels() {
  const cfg = cfgmod.load();
  const res = await call(cfg, 'conversations.list', { types: 'public_channel,private_channel', limit: 200, exclude_archived: 'true' });
  return (res.channels || []).map((c) => `${c.id} | ${c.is_private ? 'private' : 'public'} | #${c.name} | ${c.num_members || ''} members`).join('\n') || 'No channels visible to the bot.';
}

async function readHistory(args) {
  const cfg = cfgmod.load();
  const channel = String(args.channel || '').trim();
  if (!channel) throw new Error('channel id is required (from slack_list_channels)');
  const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
  const res = await call(cfg, 'conversations.history', { channel, limit });
  const users = {};
  try {
    const list = await call(cfg, 'users.list', { limit: 200 });
    for (const u of list.members || []) users[u.id] = u.real_name || u.name || u.id;
  } catch {
    /* user names are optional */
  }
  const lines = (res.messages || [])
    .slice()
    .reverse()
    .map((m) => {
      const who = users[m.user] || m.user || m.bot_id || 'unknown';
      const when = new Date(Number(m.ts) * 1000).toISOString();
      return `${when} | ${who} | ${String(m.text || '').replace(/\s+/g, ' ').slice(0, 500)}`;
    });
  return lines.join('\n') || 'No messages.';
}

async function postMessage(args) {
  const cfg = cfgmod.load();
  const channel = String(args.channel || '').trim();
  const text = String(args.text || '').trim();
  if (!channel || !text) throw new Error('channel and text are required');
  const res = await call(cfg, 'chat.postMessage', { channel, text });
  return `Posted to ${res.channel} at ${res.ts}`;
}

module.exports = {
  read: [
    {
      name: 'slack_list_channels',
      description: 'List Slack channels the bot can see, with their ids.',
      inputSchema: { type: 'object', properties: {} },
      handler: listChannels,
    },
    {
      name: 'slack_read_history',
      description: 'Read recent messages in a Slack channel, oldest first.',
      inputSchema: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'Channel id from slack_list_channels' },
          limit: { type: 'integer', description: '1-100, default 20' },
        },
        required: ['channel'],
      },
      handler: readHistory,
    },
  ],
  write: [
    {
      name: 'slack_post_message',
      description: 'Post a message to a Slack channel as the bot. Only use it when the person asked for the message to be posted.',
      inputSchema: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'Channel id' },
          text: { type: 'string' },
        },
        required: ['channel', 'text'],
      },
      handler: postMessage,
    },
  ],
};
