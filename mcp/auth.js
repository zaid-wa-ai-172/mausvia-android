#!/usr/bin/env node
'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { request, form } = require('./lib/http');
const cfgmod = require('./lib/config');
const google = require('./lib/google-auth');

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.readonly',
];

function check() {
  const cfg = cfgmod.load();
  const gaps = google.missing(cfg);
  const notion = (process.env.NOTION_TOKEN || cfgmod.connector(cfg, 'notion').token || '').trim();
  const github = (process.env.GITHUB_TOKEN || cfgmod.connector(cfg, 'github').token || '').trim();
  const slack = (process.env.SLACK_BOT_TOKEN || cfgmod.connector(cfg, 'slack').token || '').trim();
  const lines = [
    `config: ${cfgmod.CONFIG_PATH}`,
    `gmail + drive: ${gaps.length ? 'missing ' + gaps.join(', ') : 'ready'}`,
    `notion: ${notion ? 'ready' : 'missing NOTION_TOKEN'}`,
    `github: ${github ? 'ready' : 'missing GITHUB_TOKEN'}`,
    `slack: ${slack ? 'ready' : 'missing SLACK_BOT_TOKEN'}`,
    `writes: ${cfgmod.writesAllowed(cfg) ? 'enabled' : 'disabled (set "writes": true in config.json)'}`,
  ];
  process.stdout.write(lines.join('\n') + '\n');
}

async function googleLogin() {
  const cfg = cfgmod.load();
  const saved = google.credentials(cfg);
  const clientId = (process.env.GOOGLE_CLIENT_ID || saved.clientId || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || saved.clientSecret || '').trim();
  if (!clientId || !clientSecret) {
    process.stderr.write(
      [
        'Google needs an OAuth client you own (free):',
        '  1. console.cloud.google.com > APIs & Services > Enable APIs: Gmail API and Google Drive API',
        '  2. OAuth consent screen > External > add your own address as a test user',
        '  3. Credentials > Create credentials > OAuth client ID > Desktop app',
        '  4. Run: GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node mcp/auth.js google',
        '',
      ].join('\n')
    );
    process.exit(1);
  }
  const redirect = 'http://127.0.0.1:8123/oauth2callback';
  const state = crypto.randomBytes(16).toString('hex');
  const url =
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    form({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
    });

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, redirect);
    if (u.pathname !== '/oauth2callback') {
      res.writeHead(404).end();
      return;
    }
    const code = u.searchParams.get('code');
    const gotState = u.searchParams.get('state');
    if (gotState !== state) {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('State mismatch. Close this tab and run the command again.');
      return;
    }
    if (!code) {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('Google did not send a code. Close this tab and run the command again.');
      return;
    }
    try {
      const tokens = await request('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirect,
          grant_type: 'authorization_code',
        }),
      });
      res.writeHead(200, { 'content-type': 'text/plain' });
      if (!tokens.refresh_token) {
        res.end('Google did not return a refresh token. Remove the app from your Google account permissions and run this again.');
        process.stderr.write('No refresh_token returned. Remove access at myaccount.google.com/permissions and retry.\n');
      } else {
        res.end('Done. You can close this tab and go back to the terminal.');
        process.stdout.write(
          [
            '',
            'Add this to mcp/config.json under connectors.google:',
            '',
            JSON.stringify({ client_id: clientId, client_secret: clientSecret, refresh_token: tokens.refresh_token }, null, 2),
            '',
          ].join('\n')
        );
      }
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Token exchange failed: ' + err.message);
      process.stderr.write('Token exchange failed: ' + err.message + '\n');
    } finally {
      setTimeout(() => server.close(() => process.exit(0)), 200);
    }
  });
  server.listen(8123, '127.0.0.1', () => {
    process.stdout.write('Open this link, pick the Google account, and approve:\n\n' + url + '\n\nWaiting for Google to redirect back to 127.0.0.1:8123 ...\n');
  });
}

const command = process.argv[2] || 'check';
if (command === 'check') check();
else if (command === 'google') googleLogin().catch((err) => {
  process.stderr.write(err.message + '\n');
  process.exit(1);
});
else {
  process.stderr.write('usage: node auth.js check | node auth.js google\n');
  process.exit(1);
}
