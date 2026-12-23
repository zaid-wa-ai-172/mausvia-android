'use strict';

const { request, form } = require('./http');
const cfgmod = require('./config');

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
  const c = credentials(cfg);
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
