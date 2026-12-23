'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

const store = new AsyncLocalStorage();

function run(context, fn) {
  return store.run(context || {}, fn);
}

function get() {
  return store.getStore() || {};
}

module.exports = { run, get };
