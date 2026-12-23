'use strict';

const fs = require('node:fs');
const path = require('node:path');

const CONFIG_PATH = process.env.MAUSVIA_CONFIG || path.join(__dirname, '..', 'config.json');

function load() {
  let raw;
  try {
    raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new Error(`cannot read ${CONFIG_PATH}: ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${CONFIG_PATH} is not valid JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${CONFIG_PATH} must contain a JSON object`);
  }
  return parsed;
}

function envName(prefix, id) {
  return `${prefix}${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

function pick() {
  for (const value of arguments) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function section(cfg, name) {
  const value = cfg[name];
  return value && typeof value === 'object' ? value : {};
}

function providerKey(cfg, id) {
  const entry = section(cfg, 'providers')[id] || {};
  return pick(process.env[envName('', id) + '_API_KEY'], entry.key);
}

function providerBase(cfg, id, fallback) {
  const entry = section(cfg, 'providers')[id] || {};
  return pick(process.env[envName('', id) + '_BASE_URL'], entry.base, fallback);
}

function providerAccount(cfg, id) {
  const entry = section(cfg, 'providers')[id] || {};
  return pick(process.env[envName('', id) + '_ACCOUNT_ID'], entry.account);
}

function connector(cfg, id) {
  return section(cfg, 'connectors')[id] || {};
}

function connectorBase(cfg, id, fallback) {
  return pick(process.env[envName('MAUSVIA_', id) + '_BASE'], connector(cfg, id).base, fallback);
}

function defaults(cfg) {
  return section(cfg, 'defaults');
}

function shellAllowed(cfg) {
  if (process.env.MAUSVIA_SHELL === '1') return true;
  const computer = section(cfg, 'computer');
  return cfg.shell === true || computer.shell === true;
}

function localToolsEnabled(cfg) {
  if (cfg.local === true) return true;
  const computer = section(cfg, 'computer');
  return computer.local === true;
}

function writesAllowed(cfg) {
  if (process.env.MAUSVIA_WRITES === '1') return true;
  return cfg.writes === true;
}

module.exports = {
  CONFIG_PATH,
  load,
  section,
  providerKey,
  providerBase,
  providerAccount,
  connector,
  connectorBase,
  defaults,
  writesAllowed,
  shellAllowed,
  localToolsEnabled,
};
