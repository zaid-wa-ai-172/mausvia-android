#!/usr/bin/env node
'use strict';

const http = require('node:http');
const readline = require('node:readline');
const cfgmod = require('./lib/config');
const { handle, buildTools, NAME, VERSION } = require('./lib/mcp');
const oauth = require('./lib/oauth');
const requestContext = require('./lib/request-context');

const argv = process.argv.slice(2);
function flag(name) {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
}
const httpMode = argv.includes('--http');
const port = Number(flag('--port') || process.env.MAUSVIA_MCP_PORT || 8765);
const host = flag('--host') || process.env.MAUSVIA_MCP_HOST || '127.0.0.1';

function log(line) {
  process.stderr.write(`${line}\n`);
}

function respond(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n');
}

function startStdio() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      respond({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
      return;
    }
    try {
      const out = Array.isArray(message)
        ? (await Promise.all(message.map(handle))).filter(Boolean)
        : await handle(message);
      if (out) respond(out);
    } catch (err) {
      log(`mcp error: ${err && err.message ? err.message : err}`);
      if (message && message.id !== undefined) respond({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: String(err && err.message ? err.message : err) } });
    }
  });
  rl.on('close', () => process.exit(0));
  log(`${NAME} ${VERSION} on stdio, ${buildTools().length} tools`);
}

function tokenOf(cfg) {
  return String(process.env.MAUSVIA_MCP_TOKEN || (cfg.http && cfg.http.token) || '').trim();
}

function isLoopback(name) {
  return ['127.0.0.1', '::1', 'localhost'].includes(name);
}

function startHttp() {
  const cfg = cfgmod.load();
  const token = tokenOf(cfg);
  if (!token && !isLoopback(host)) {
    log('refusing to listen on a non-loopback address without MAUSVIA_MCP_TOKEN or http.token in config.json');
    process.exit(1);
  }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    // Browser clients (the app's dev mode, an inspector) need CORS; the bearer
    // token is what actually protects the endpoint.
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'authorization, content-type, accept, mcp-protocol-version');
    res.setHeader('access-control-allow-methods', 'POST, GET, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name: NAME, version: VERSION, tools: buildTools().length }));
      return;
    }
    if (url.pathname.startsWith('/oauth/')) {
      const handled = await oauth.handle(req, res, url).catch((err) => {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(err && err.message ? err.message : err) }));
        return true;
      });
      if (handled) return;
    }
    if (url.pathname !== '/mcp' && url.pathname !== '/') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found. The MCP endpoint is /mcp' }));
      return;
    }
    if (req.method === 'DELETE') {
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'GET') {
      res.writeHead(405, { allow: 'POST, DELETE', 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'this server answers MCP over POST /mcp' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST, DELETE' }).end();
      return;
    }
    if (token) {
      const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      if (given !== token) {
        res.writeHead(401, { 'www-authenticate': 'Bearer', 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'unauthorized' } }));
        return;
      }
    }
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 8 * 1024 * 1024) {
        res.writeHead(413).end();
        return;
      }
    }
    let message;
    try {
      message = JSON.parse(body || '{}');
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }));
      return;
    }
    const ctx = { googleRefreshToken: String(req.headers['x-mausvia-google'] || '').trim() };
    let out;
    try {
      out = await requestContext.run(ctx, () => (Array.isArray(message) ? Promise.all(message.map(handle)).then((r) => r.filter(Boolean)) : handle(message)));
    } catch (err) {
      out = { jsonrpc: '2.0', id: (message && message.id) || null, error: { code: -32603, message: String(err && err.message ? err.message : err) } };
    }
    if (!out || (Array.isArray(out) && out.length === 0)) {
      res.writeHead(202).end();
      return;
    }
    const wantsSse = String(req.headers.accept || '').includes('text/event-stream');
    if (wantsSse) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.end(`event: message\ndata: ${JSON.stringify(out)}\n\n`);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
  });
  server.listen(port, host, () => {
    log(`${NAME} ${VERSION} on http://${host}:${port}/mcp (${buildTools().length} tools, ${token ? 'bearer token required' : 'no token'})`);
  });
}

if (httpMode) startHttp();
else startStdio();
