'use strict';

const { spawnSync } = require('node:child_process');
const cfgmod = require('./config');

const CANDIDATES = ['podman', 'docker'];

function computerConfig() {
  const cfg = cfgmod.load();
  const computer = cfgmod.section(cfg, 'computer');
  const desktop = computer.desktop && typeof computer.desktop === 'object' ? computer.desktop : {};
  return {
    enabled: computer.desktop === true || desktop.enabled === true || process.env.MAUSVIA_DESKTOP === '1',
    runtime: String(desktop.runtime || process.env.MAUSVIA_CONTAINER_RUNTIME || ''),
    image: String(desktop.image || process.env.MAUSVIA_DESKTOP_IMAGE || 'mausvia-desktop:latest'),
    memoryGb: Math.min(Math.max(Number(desktop.memory_gb) || 4, 1), 64),
    cpus: Math.min(Math.max(Number(desktop.cpus) || 2, 1), 32),
    pidsLimit: Math.min(Math.max(Number(desktop.pids_limit) || 512, 64), 8192),
    maxInstances: Math.min(Math.max(Number(desktop.max_instances) || 2, 1), 16),
    idleMinutes: Math.min(Math.max(Number(desktop.idle_minutes) || 15, 1), 720),
    maxLifetimeMinutes: Math.min(Math.max(Number(desktop.max_lifetime_minutes) || 120, 5), 1440),
  };
}

function version(bin) {
  const res = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 10000 });
  if (res.error || res.status !== 0) return null;
  return String(res.stdout || res.stderr || '').trim().split('\n')[0];
}

let cached = null;

function detect(force) {
  if (cached && !force) return cached;
  const settings = computerConfig();
  const order = settings.runtime ? [settings.runtime] : CANDIDATES;
  for (const bin of order) {
    const found = version(bin);
    if (found) {
      cached = { name: bin, version: found, available: true };
      return cached;
    }
  }
  cached = {
    name: null,
    version: null,
    available: false,
    tried: order,
    error: `No container runtime found (tried ${order.join(', ')}). Install Docker Engine/Desktop or Podman, and make sure the command works in the shell that starts the MCP server.`,
  };
  return cached;
}

function run(runtime, args, opts) {
  const o = opts || {};
  const res = spawnSync(runtime, args, {
    encoding: o.binary ? 'buffer' : 'utf8',
    timeout: o.timeoutMs || 60000,
    maxBuffer: o.maxBuffer || 16 * 1024 * 1024,
    env: process.env,
  });
  if (res.error) {
    if (res.error.code === 'ETIMEDOUT') throw new Error(`${runtime} ${args[0]} timed out after ${o.timeoutMs || 60000} ms`);
    throw new Error(`${runtime} ${args[0]} failed: ${res.error.message}`);
  }
  const stdout = o.binary ? res.stdout : String(res.stdout || '');
  const stderr = o.binary ? '' : String(res.stderr || '');
  if (res.status !== 0 && !o.allowFailure) {
    const detail = (stderr || (o.binary ? '' : stdout)).trim().split('\n').slice(-3).join(' ');
    throw new Error(`${runtime} ${args.slice(0, 3).join(' ')} exited ${res.status}${detail ? ': ' + detail : ''}`);
  }
  return { status: res.status, stdout, stderr };
}

module.exports = { computerConfig, detect, run };
