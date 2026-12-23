'use strict';

const crypto = require('node:crypto');
const { request, form } = require('./http');

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.readonly',
];

// The refresh token is handed to the caller once and never stored on the
// server: a free host has no persistent disk, and the phone keeps it in the
// Android Keystore instead.
const pending = new Map();
const TTL_MS = 10 * 60 * 1000;

function prune() {
  const now = Date.now();
  for (const [key, value] of pending) if (now - value.at > TTL_MS) pending.delete(key);
}

function credentials() {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return { clientId, clientSecret };
}

function publicBase(req) {
  const configured = String(process.env.MAUSVIA_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  return `${proto}://${host}`;
}

function html(res, status, title, body) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>${title}</title><body style="font-family:system-ui,sans-serif;margin:0;padding:32px 20px;background:#0f0f10;color:#eee">` +
      `<h1 style="font-size:22px;margin:0 0 12px">${title}</h1><div style="font-size:16px;line-height:1.5;color:#bbb">${body}</div></body>`
  );
}

async function handle(req, res, url) {
  const path = url.pathname;
  const { clientId, clientSecret } = credentials();

  if (path === '/oauth/google/start') {
    if (!clientId || !clientSecret) {
      html(res, 500, 'Google is not configured', 'This server has no GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET yet.');
      return true;
    }
    const state = String(url.searchParams.get('state') || '').trim() || crypto.randomBytes(16).toString('hex');
    const redirect = `${publicBase(req)}/oauth/google/callback`;
    const target =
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
    res.writeHead(302, { location: target });
    res.end();
    return true;
  }

  if (path === '/oauth/google/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') || '';
    const error = url.searchParams.get('error');
    if (error) {
      html(res, 400, 'Google said no', `Google returned <code>${error}</code>. Close this tab and try again from Mausvia.`);
      return true;
    }
    if (!code) {
      html(res, 400, 'Missing code', 'Google did not send an authorisation code. Close this tab and try again from Mausvia.');
      return true;
    }
    try {
      const tokens = await request('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: `${publicBase(req)}/oauth/google/callback`,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokens.refresh_token) {
        html(res, 400, 'No refresh token', 'Google did not return a refresh token. Remove Mausvia at myaccount.google.com/permissions, then connect again from the app.');
        return true;
      }
      prune();
      pending.set(state, { refresh_token: tokens.refresh_token, at: Date.now() });
      html(res, 200, 'Google connected', 'You can close this tab and go back to Mausvia. The app picks it up in a few seconds.');
    } catch (err) {
      html(res, 500, 'Could not finish', `Google token exchange failed: ${String(err.message || err).slice(0, 200)}`);
    }
    return true;
  }

  if (path === '/oauth/google/result') {
    const state = String(url.searchParams.get('state') || '');
    const hit = pending.get(state);
    if (!hit) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ pending: true }));
      return true;
    }
    pending.delete(state);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ refresh_token: hit.refresh_token }));
    return true;
  }

  return false;
}

module.exports = { handle };
