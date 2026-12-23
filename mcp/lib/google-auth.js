'use strict';

const { request, form } = require('./http');
const cfgmod = require('./config');
const ctx = require('./request-context');

const TOKEN_URL = process.env.MAUSVIA_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
let cached = null;

function credentials(cfg) {
  const c = cfgmod.connector(cfg, 'google');
  const clientId = (process.env.GOOGLE_CLIENT_ID || c.client_id || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || c.client_secret || '').trim();
  const refreshToken = (process.env.GOOGLE_REFRESH_TOKEN || c.refresh_token || '').trim();
  return { clientId, clientSecret, refreshToken };
}

function missing(cfg) {
  const c = credentials(cfg);
  const gaps = [];
  if (!c.clientId) gaps.push('GOOGLE_CLIENT_ID');
  if (!c.clientSecret) gaps.push('GOOGLE_CLIENT_SECRET');
  if (!c.refreshToken) gaps.push('GOOGLE_REFRESH_TOKEN');
  return gaps;
}

async function accessToken() {
  const cfg = cfgmod.load();
  const fromRequest = String(ctx.get().googleRefreshToken || '').trim();
  const base = credentials(cfg);
  const c = fromRequest
    ? { clientId: base.clientId, clientSecret: base.clientSecret, refreshToken: fromRequest }
    : base;
  if (fromRequest && (!c.clientId || !c.clientSecret)) {
    throw new Error('the server has no GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET, so it cannot refresh the Google token sent by the app');
  }
  if (fromRequest) {
    const key = 'req:' + c.refreshToken;
    if (cached && cached.key === key && cached.expiresAt > Date.now() + 60000) return cached.token;
    const res = await request(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: 'refresh_token' }),
    });
    if (!res.access_token) throw new Error('Google did not refresh the token from the app; connect Google again in the app');
    cached = { key, token: res.access_token, expiresAt: Date.now() + (Number(res.expires_in) || 3500) * 1000 };
    return cached.token;
  }
  const gaps = missing(cfg);
  if (gaps.length) {
    throw new Error(`Google is not set up yet (missing ${gaps.join(', ')}). Run: node mcp/auth.js google`);
  }
  if (cached && cached.token && cached.expiresAt > Date.now() + 60000) return cached.token;
  const res = await request(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      client_id: c.clientId,
      client_secret: c.clientSecret,
      refresh_token: c.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.access_token) throw new Error('Google did not return an access token; run node mcp/auth.js google again');
  cached = { token: res.access_token, expiresAt: Date.now() + (Number(res.expires_in) || 3500) * 1000 };
  return cached.token;
}

function base64url(value) {
  return Buffer.from(value, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(value) {
  const padded = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf8');
}

module.exports = { credentials, missing, accessToken, base64url, fromBase64url };
