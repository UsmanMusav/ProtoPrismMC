'use strict';

const path = require('path');
const { readJson, writeJson } = require('./util');
const { DEFAULT_SETTINGS } = require('./instances');

class Settings {
  constructor({ dataDir, defaults = {} }) {
    this.file = path.join(dataDir, 'settings.json');
    this.defaults = { ...DEFAULT_SETTINGS, ...defaults };
  }

  async get() {
    const stored = await readJson(this.file, {});
    return { ...this.defaults, ...stored };
  }

  async set(patch) {
    const current = await this.get();
    const next = { ...current };
    for (const [key, value] of Object.entries(patch || {})) {
      if (key === 'memory' && value && typeof value === 'object') {
        next.memory = { ...current.memory, ...value };
      } else {
        next[key] = value;
      }
    }
    await writeJson(this.file, next);
    return next;
  }
}

module.exports = { Settings };
