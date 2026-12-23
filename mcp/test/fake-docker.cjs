#!/usr/bin/env node
// Stands in for docker/podman in the desktop test: records every call, keeps
// container state in a folder, and answers the small set of commands the
// desktop backend uses. It does not run anything.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const log = process.env.FAKE_DOCKER_LOG;
const state = process.env.FAKE_DOCKER_STATE;
if (log) fs.appendFileSync(log, JSON.stringify(args) + '\n');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const name = args.find((a) => String(a).startsWith('mausvia-bot-'));
const file = state && name ? path.join(state, name + '.json') : null;

function read() {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function write(value) {
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function all() {
  try {
    return fs
      .readdirSync(state)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(fs.readFileSync(path.join(state, f), 'utf8')));
  } catch {
    return [];
  }
}

switch (args[0]) {
  case '--version':
    process.stdout.write('Docker version 27.0.0-fake\n');
    process.exit(0);
    break;
  case 'image':
    process.exit(process.env.FAKE_NO_IMAGE === '1' ? 1 : 0);
    break;
  case 'inspect': {
    const state_ = read();
    if (!state_) {
      process.stderr.write('no such container\n');
      process.exit(1);
    }
    process.stdout.write((state_.running ? 'true' : 'false') + '\n');
    process.exit(0);
    break;
  }
  case 'ps':
    process.stdout.write(all().filter((s) => s.running).map((s) => s.name).join('\n') + '\n');
    process.exit(0);
    break;
  case 'run':
    write({ name, running: true });
    process.stdout.write('fake-' + name + '\n');
    process.exit(0);
    break;
  case 'start': {
    const s = read();
    if (!s) process.exit(1);
    s.running = true;
    write(s);
    process.exit(0);
    break;
  }
  case 'stop': {
    const s = read();
    if (!s) process.exit(1);
    s.running = false;
    write(s);
    process.exit(0);
    break;
  }
  case 'port':
    process.stdout.write((args[2] === '5900/tcp' ? '127.0.0.1:49153' : '127.0.0.1:49154') + '\n');
    process.exit(0);
    break;
  case 'exec':
    if (args.includes('cat')) process.stdout.write(Buffer.from(PNG, 'base64'));
    else process.stdout.write('exec ok\n');
    process.exit(0);
    break;
  default:
    process.exit(0);
}
