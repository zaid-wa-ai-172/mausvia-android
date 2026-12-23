'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const cfgmod = require('../lib/config');
const bots = require('../lib/bots');

const MAX_OUTPUT = 20000;

function resolveInside(dir, relative) {
  const clean = String(relative || '').replace(/^\/+/, '');
  const full = path.resolve(dir, clean);
  if (full !== dir && !full.startsWith(dir + path.sep)) throw new Error('path escapes the bot\'s own folder');
  return full;
}

function shellInfo() {
  const cfg = cfgmod.load();
  const shellCfg = cfg.computer && typeof cfg.computer === 'object' ? cfg.computer : {};
  const enabled = cfgmod.shellAllowed(cfg);
  const bwrap = spawnSync('bwrap', ['--version'], { encoding: 'utf8' });
  return {
    enabled,
    network: shellCfg.network === true,
    timeoutMs: Math.min(Math.max(Number(shellCfg.timeout_ms) || 30000, 1000), 300000),
    bwrap: bwrap.status === 0,
  };
}

async function computerStatus() {
  const cfg = cfgmod.load();
  const info = shellInfo();
  const runtime = require('../lib/runtime');
  const rt = runtime.detect();
  const settings = runtime.computerConfig();
  const backends = [
    '',
    'backends:',
    `  this computer (shell + files) | ${info.enabled ? 'enabled, no isolation' : 'off (opt in with "shell": true)'}`,
    `  local VM (container desktop)  | ${settings.enabled ? 'enabled' : 'off (opt in with "computer": {"desktop": true})'} | runtime: ${rt.available ? `${rt.name} ${rt.version}` : 'not found'}`,
    '  cloud desktop                | not part of this server (paid, hosted)',
  ];
  const lines = [
    `shell: ${info.enabled ? 'enabled' : 'disabled (set "shell": true in config.json or MAUSVIA_SHELL=1)'}`,
    `sandbox: ${info.bwrap ? 'bubblewrap available (read-only system, private /tmp, only the bot folder writable)' : 'bubblewrap not found, so a shell runs as your user with the bot folder as its working directory'}`,
    `network from the shell: ${info.network ? 'allowed' : 'blocked when bubblewrap is used, otherwise whatever your machine has'}`,
    `state dir: ${bots.STATE}`,
    ...backends,
  ];
  for (const bot of bots.list(cfg)) {
    const dirs = bots.dirs(bot.id);
    lines.push(`${bot.id} | files ${Math.round(bots.sizeOf(dirs.files) / 1024)} KB | ${dirs.files}`);
  }
  return lines.join('\n');
}

async function listFiles(args) {
  const cfg = cfgmod.load();
  const bot = bots.get(cfg, args.bot);
  const dirs = bots.dirs(bot.id);
  const target = resolveInside(dirs.files, args.path || '');
  const entries = fs.readdirSync(target, { withFileTypes: true });
  if (!entries.length) return `${target} is empty`;
  return entries
    .map((e) => {
      const full = path.join(target, e.name);
      const size = e.isDirectory() ? '-' : String(fs.statSync(full).size);
      return `${e.isDirectory() ? 'dir ' : 'file'} | ${size.padStart(8)} | ${path.relative(dirs.files, full)}`;
    })
    .join('\n');
}

async function readFile(args) {
  const cfg = cfgmod.load();
  const bot = bots.get(cfg, args.bot);
  const dirs = bots.dirs(bot.id);
  const file = resolveInside(dirs.files, args.path);
  const text = fs.readFileSync(file, 'utf8');
  return text.length > 40000 ? text.slice(0, 40000) + '\n[cut]' : text;
}

async function writeFile(args) {
  const cfg = cfgmod.load();
  const bot = bots.get(cfg, args.bot);
  const dirs = bots.dirs(bot.id);
  const file = resolveInside(dirs.files, args.path);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, String(args.content === undefined ? '' : args.content));
  return `Wrote ${fs.statSync(file).size} bytes to ${path.relative(dirs.files, file)} for bot ${bot.id}`;
}

function runShell(command, cwd, timeoutMs, useBwrap, network) {
  const inner = ['sh', '-lc', command];
  let bin = 'sh';
  let argv = ['-lc', command];
  if (useBwrap) {
    bin = 'bwrap';
    argv = [
      '--ro-bind', '/usr', '/usr',
      '--ro-bind', '/bin', '/bin',
      '--ro-bind', '/lib', '/lib',
      '--ro-bind-try', '/lib64', '/lib64',
      '--ro-bind-try', '/etc/alternatives', '/etc/alternatives',
      '--ro-bind-try', '/etc/ssl', '/etc/ssl',
      '--proc', '/proc',
      '--dev', '/dev',
      '--tmpfs', '/tmp',
      '--bind', cwd, '/work',
      '--chdir', '/work',
      '--unshare-pid',
      '--die-with-parent',
      '--setenv', 'HOME', '/work',
      '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
    ];
    if (!network) argv.push('--unshare-net');
    argv.push(...inner);
  }
  return new Promise((resolve) => {
    const child = spawn(bin, argv, {
      cwd,
      env: { HOME: cwd, PATH: '/usr/local/bin:/usr/bin:/bin', TMPDIR: path.join(cwd, '.tmp') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      if (out.length < MAX_OUTPUT) out += d.toString();
    });
    child.stderr.on('data', (d) => {
      if (err.length < MAX_OUTPUT) err += d.toString();
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const parts = [`exit ${signal ? `signal ${signal}` : code}`];
      if (out.trim()) parts.push('stdout:\n' + out.trim().slice(0, MAX_OUTPUT));
      if (err.trim()) parts.push('stderr:\n' + err.trim().slice(0, MAX_OUTPUT));
      if (!out.trim() && !err.trim()) parts.push('(no output)');
      resolve(parts.join('\n'));
    });
  });
}

async function botShell(args) {
  const cfg = cfgmod.load();
  const info = shellInfo();
  if (!info.enabled) throw new Error('the shell is off. Set "shell": true in mcp/config.json (or MAUSVIA_SHELL=1) to allow it.');
  const bot = bots.get(cfg, args.bot);
  const command = String(args.command || '').trim();
  if (!command) throw new Error('command is required');
  const dirs = bots.dirs(bot.id);
  fs.mkdirSync(path.join(dirs.files, '.tmp'), { recursive: true });
  const timeoutMs = Math.min(Math.max(Number(args.timeout_s) * 1000 || info.timeoutMs, 1000), 120000);
  return runShell(command, dirs.files, timeoutMs, info.bwrap, info.network);
}

const TOOLS = [
  {
    name: 'computer_status',
    description: 'Show what the per-bot computer can do on this machine: shell on or off, sandbox available, and each bot\'s scratch folder.',
    inputSchema: { type: 'object', properties: {} },
    handler: computerStatus,
  },
  {
    name: 'bot_list_files',
    description: 'List files in a bot\'s own scratch folder.',
    inputSchema: {
      type: 'object',
      properties: { bot: { type: 'string' }, path: { type: 'string', description: 'Subfolder, optional' } },
      required: ['bot'],
    },
    handler: listFiles,
  },
  {
    name: 'bot_read_file',
    description: 'Read a text file from a bot\'s scratch folder.',
    inputSchema: {
      type: 'object',
      properties: { bot: { type: 'string' }, path: { type: 'string' } },
      required: ['bot', 'path'],
    },
    handler: readFile,
  },
  {
    name: 'bot_write_file',
    description: 'Write a text file into a bot\'s scratch folder.',
    inputSchema: {
      type: 'object',
      properties: { bot: { type: 'string' }, path: { type: 'string' }, content: { type: 'string' } },
      required: ['bot', 'path'],
    },
    handler: writeFile,
  },
];

const SHELL_TOOL = {
  name: 'bot_shell',
  description: 'Run a shell command for one bot inside its own folder. This is a shell on the machine that runs the server, not a virtual machine: it shares the host kernel. Only listed when the shell is enabled in config.',
  inputSchema: {
    type: 'object',
    properties: {
      bot: { type: 'string' },
      command: { type: 'string' },
      timeout_s: { type: 'integer', description: 'Seconds, default from config (30)' },
    },
    required: ['bot', 'command'],
  },
  handler: botShell,
};

module.exports = { TOOLS, SHELL_TOOL };
