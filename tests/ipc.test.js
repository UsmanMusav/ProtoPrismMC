'use strict';

/**
 * Статическая проверка моста IPC: каждый канал, который вызывается из
 * preload.js, должен быть зарегистрирован в main.js и наоборот.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const preload = fs.readFileSync(path.join(root, 'electron/preload.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'electron/main.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src/renderer.js'), 'utf8');

const invoked = new Set([...preload.matchAll(/invoke\('([^']+)'/g)].map((m) => m[1]));
const handled = new Set([...main.matchAll(/handle\('([^']+)'/g)].map((m) => m[1]));

test('все каналы preload зарегистрированы в main', () => {
  const missing = [...invoked].filter((channel) => !handled.has(channel));
  assert.deepEqual(missing, [], `нет обработчиков: ${missing.join(', ')}`);
});

test('все обработчики main доступны из preload', () => {
  const unused = [...handled].filter((channel) => !invoked.has(channel));
  assert.deepEqual(unused, [], `не проброшены в preload: ${unused.join(', ')}`);
});

test('безопасность: contextIsolation включён, nodeIntegration выключен', () => {
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /sandbox:\s*false/);
});

test('рендерер не требует Node.js напрямую', () => {
  assert.ok(!/require\(/.test(renderer), 'в renderer.js не должно быть require()');
  assert.ok(!/process\./.test(renderer), 'в renderer.js не должно быть process.*');
});

test('внешние ссылки открываются только через системный браузер', () => {
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /shell\.openExternal/);
  assert.match(main, /\^https\?:/);
});

test('CSP запрещает inline-скрипты в интерфейсе', () => {
  const html = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
  assert.ok(!/<script>[^<]/.test(html), 'inline-скриптов быть не должно');
});
