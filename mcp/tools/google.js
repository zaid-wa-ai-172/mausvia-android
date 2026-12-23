'use strict';

const { request, form, excerpt } = require('../lib/http');
const cfgmod = require('../lib/config');
const google = require('../lib/google-auth');

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const DRIVE = 'https://www.googleapis.com/drive/v3';

function gmailBase(cfg) {
  return cfgmod.connectorBase(cfg, 'gmail', GMAIL);
}

function driveBase(cfg) {
  return cfgmod.connectorBase(cfg, 'drive', DRIVE);
}

async function headers() {
  return { authorization: `Bearer ${await google.accessToken()}` };
}

function headerOf(message, name) {
  const headers = ((message.payload || {}).headers || []);
  const found = headers.find((h) => String(h.name).toLowerCase() === name.toLowerCase());
  return found ? found.value : '';
}

function walkParts(part, out) {
  if (!part) return out;
  if (part.body && part.body.data) out.push({ mime: part.mimeType || '', text: google.fromBase64url(part.body.data) });
  for (const child of part.parts || []) walkParts(child, out);
  return out;
}

function plainText(message) {
  const parts = walkParts((message.payload || {}), []);
  const plain = parts.filter((p) => p.mime === 'text/plain').map((p) => p.text).join('\n');
  const html = parts.filter((p) => p.mime === 'text/html').map((p) => p.text).join('\n');
  const body = plain || html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  return body.trim() || String(message.snippet || '');
}

async function gmailSearch(args) {
  const cfg = cfgmod.load();
  const h = await headers();
  const max = Math.min(Math.max(Number(args.max_results) || 10, 1), 25);
  const q = String(args.query || '').trim();
  const list = await request(`${gmailBase(cfg)}/messages?maxResults=${max}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { headers: h });
  const ids = (list.messages || []).map((m) => m.id);
  if (!ids.length) return 'No messages matched.';
  const lines = [];
  for (const id of ids) {
    const msg = await request(`${gmailBase(cfg)}/messages/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`, { headers: h });
    lines.push(`${id} | ${headerOf(msg, 'Date')} | ${headerOf(msg, 'From')} | ${headerOf(msg, 'Subject') || '(no subject)'} | ${excerpt(msg.snippet || '').slice(0, 120)}`);
  }
  return lines.join('\n');
}

async function gmailRead(args) {
  const cfg = cfgmod.load();
  const id = String(args.message_id || '').trim();
  if (!id) throw new Error('message_id is required');
  const h = await headers();
  const msg = await request(`${gmailBase(cfg)}/messages/${encodeURIComponent(id)}?format=full`, { headers: h });
  return [
    `From: ${headerOf(msg, 'From')}`,
    `To: ${headerOf(msg, 'To')}`,
    `Date: ${headerOf(msg, 'Date')}`,
    `Subject: ${headerOf(msg, 'Subject')}`,
    '',
    plainText(msg).slice(0, 20000),
  ].join('\n');
}

async function gmailSend(args) {
  const cfg = cfgmod.load();
  const to = String(args.to || '').trim();
  const subject = String(args.subject || '').trim();
  const body = String(args.body || '');
  if (!to || !subject) throw new Error('to and subject are required');
  const h = await headers();
  const lines = [
    `To: ${to}`,
    args.cc ? `Cc: ${args.cc}` : null,
    args.bcc ? `Bcc: ${args.bcc}` : null,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
  ].filter((l) => l !== null);
  const raw = google.base64url(lines.join('\r\n'));
  const res = await request(`${gmailBase(cfg)}/messages/send`, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, h),
    body: JSON.stringify({ raw }),
  });
  return `Sent. id ${res.id || '(unknown)'} thread ${res.threadId || '(unknown)'}`;
}

async function driveSearch(args) {
  const cfg = cfgmod.load();
  const h = await headers();
  const max = Math.min(Math.max(Number(args.max_results) || 10, 1), 25);
  const term = String(args.query || '').trim();
  const q = term ? `name contains '${term.replace(/'/g, "\\'")}' and trashed = false` : 'trashed = false';
  const res = await request(
    `${driveBase(cfg)}/files?q=${encodeURIComponent(q)}&pageSize=${max}&fields=${encodeURIComponent('files(id,name,mimeType,modifiedTime,webViewLink,size)')}&orderBy=modifiedTime desc`,
    { headers: h }
  );
  const files = res.files || [];
  if (!files.length) return 'No files matched.';
  return files.map((f) => `${f.id} | ${f.modifiedTime || ''} | ${f.mimeType} | ${f.name} | ${f.webViewLink || ''}`).join('\n');
}

const EXPORTS = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.presentation': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
};

async function driveRead(args) {
  const cfg = cfgmod.load();
  const id = String(args.file_id || '').trim();
  if (!id) throw new Error('file_id is required');
  const h = await headers();
  const meta = await request(`${driveBase(cfg)}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent('id,name,mimeType,size,modifiedTime')}`, { headers: h });
  const exportAs = EXPORTS[meta.mimeType];
  const text = exportAs
    ? await request(`${driveBase(cfg)}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(exportAs)}`, { headers: h, asText: true })
    : await request(`${driveBase(cfg)}/files/${encodeURIComponent(id)}?alt=media`, { headers: h, asText: true });
  return `# ${meta.name} (${meta.mimeType})\n\n${String(text).slice(0, 40000)}`;
}

module.exports = {
  read: [
    {
      name: 'gmail_search',
      description: 'Search the connected Gmail inbox. Returns one line per message: id | date | from | subject | snippet. Use gmail_read with an id to read one.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Gmail search query, same syntax as the Gmail search box (e.g. "from:stripe newer_than:7d", "is:unread")' },
          max_results: { type: 'integer', description: 'How many messages to return, 1-25 (default 10)' },
        },
      },
      handler: gmailSearch,
    },
    {
      name: 'gmail_read',
      description: 'Read one Gmail message in full by id (from gmail_search).',
      inputSchema: {
        type: 'object',
        properties: { message_id: { type: 'string', description: 'Gmail message id' } },
        required: ['message_id'],
      },
      handler: gmailRead,
    },
    {
      name: 'drive_search',
      description: 'Search Google Drive by file name. Returns one line per file: id | modified | mimeType | name | link.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text the file name should contain' },
          max_results: { type: 'integer', description: 'How many files to return, 1-25 (default 10)' },
        },
      },
      handler: driveSearch,
    },
    {
      name: 'drive_read',
      description: 'Read a Google Drive file by id. Google Docs, Sheets and Slides come back as text; other files are returned as text when they are text-like.',
      inputSchema: {
        type: 'object',
        properties: { file_id: { type: 'string', description: 'Drive file id from drive_search' } },
        required: ['file_id'],
      },
      handler: driveRead,
    },
  ],
  write: [
    {
      name: 'gmail_send',
      description: 'Send an email from the connected Gmail account. This sends as the account owner, so only use it when the person asked for the message to be sent.',
      inputSchema: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient address' },
          subject: { type: 'string' },
          body: { type: 'string', description: 'Plain-text body' },
          cc: { type: 'string' },
          bcc: { type: 'string' },
        },
        required: ['to', 'subject', 'body'],
      },
      handler: gmailSend,
    },
  ],
};
