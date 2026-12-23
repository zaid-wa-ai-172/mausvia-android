'use strict';

const fs = require('node:fs');
const path = require('node:path');
const cfgmod = require('./config');

const STATE = process.env.MAUSVIA_STATE_DIR || path.join(__dirname, '..', 'state');
const REGISTRY = path.join(STATE, 'bots.json');

function safeId(value) {
  const id = String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!id) throw new Error('a bot needs an id of letters, digits, dash or underscore');
  if (id.length > 40) throw new Error('bot id is too long (max 40 characters)');
  return id;
}

function readRegistry() {
  try {
    const parsed = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
    return Array.isArray(parsed.bots) ? parsed.bots : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new Error(`${REGISTRY} is not valid JSON: ${err.message}`);
  }
}

function writeRegistry(bots) {
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(REGISTRY, JSON.stringify({ bots }, null, 2) + '\n');
}

function configured(cfg) {
  const fromConfig = Array.isArray(cfg.bots) ? cfg.bots : [];
  return fromConfig
    .filter((b) => b && b.id)
    .map((b) => ({ id: safeId(b.id), name: String(b.name || b.id) }));
}

function list(cfg) {
  const merged = new Map();
  for (const bot of configured(cfg)) merged.set(bot.id, bot);
  for (const bot of readRegistry()) merged.set(bot.id, bot);
  return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function get(cfg, id) {
  const wanted = safeId(id);
  const found = list(cfg).find((b) => b.id === wanted);
  if (!found) {
    const known = list(cfg).map((b) => b.id);
    throw new Error(`unknown bot "${id}". Known bots: ${known.length ? known.join(', ') : '(none, create one with bot_create)'}`);
  }
  return found;
}

function create(cfg, id, name) {
  const botId = safeId(id);
  const bots = readRegistry();
  if (list(cfg).some((b) => b.id === botId)) throw new Error(`bot "${botId}" already exists`);
  const bot = { id: botId, name: String(name || botId), created_at: new Date().toISOString() };
  bots.push(bot);
  writeRegistry(bots);
  return bot;
}

function dirs(id) {
  const botId = safeId(id);
  const base = path.join(STATE, 'bots', botId);
  const profile = path.join(base, 'browser-profile');
  const files = path.join(base, 'files');
  const shots = path.join(base, 'screenshots');
  for (const dir of [profile, files, shots]) fs.mkdirSync(dir, { recursive: true });
  return { base, profile, files, shots };
}

function sizeOf(dir) {
  let total = 0;
  const walk = (current) => {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) walk(full);
        else total += fs.statSync(full).size;
      } catch {
        /* a file that vanished mid-walk does not matter */
      }
    }
  };
  walk(dir);
  return total;
}

module.exports = { STATE, safeId, list, get, create, dirs, sizeOf };
