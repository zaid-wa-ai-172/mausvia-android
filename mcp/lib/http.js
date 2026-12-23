'use strict';

const TIMEOUT_MS = Number(process.env.MAUSVIA_HTTP_TIMEOUT_MS || 60000);

function redact(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return String(url);
  }
}

function excerpt(text) {
  return String(text || '').replace(/\s+/g, ' ').slice(0, 400);
}

async function request(url, opts) {
  const o = opts || {};
  const method = o.method || 'GET';
  const timeoutMs = o.timeoutMs || TIMEOUT_MS;
  const headers = Object.assign({}, o.headers || {});
  let res;
  try {
    res = await fetch(url, { method, headers, body: o.body, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const reason = err && err.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : (err && err.message) || String(err);
    throw new Error(`${method} ${redact(url)} failed: ${reason}`);
  }
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${method} ${redact(url)} returned ${res.status}: ${excerpt(text) || '(empty body)'}`);
  }
  if (o.asText) return text;
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function form(fields) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== null) p.set(k, String(v));
  }
  return p.toString();
}

module.exports = { request, form, redact, excerpt };
