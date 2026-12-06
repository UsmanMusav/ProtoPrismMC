'use strict';

// Регрессия бага «бесконечно создаю сборку»: любой сетевой вызов обязан
// обрываться по таймауту и отдавать понятную ошибку на русском.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { fetchWithTimeout, fetchFirst, HttpError } = require('../electron/core/util');
const { Versions } = require('../electron/core/versions');
const { Loaders } = require('../electron/core/loaders');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pp-timeout-'));
}

// Сервер, который принимает соединение, но никогда не отвечает.
function silentServer() {
  const sockets = new Set();
  const server = http.createServer(() => {});
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => done());
          })
      });
    });
  });
}

test('fetchWithTimeout обрывает молчащий сервер', async () => {
  const server = await silentServer();
  const started = Date.now();
  await assert.rejects(
    () => fetchWithTimeout(`${server.url}/versions.json`, { timeout: 300 }),
    (err) => {
      assert.match(err.message, /не ответил за 0 с|не ответил/);
      assert.match(err.message, /VPN/);
      return true;
    }
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 3000, `ожидали быстрый обрыв, прошло ${elapsed} мс`);
  await server.close();
});

test('fetchFirst идёт по зеркалам, когда первое молчит', async () => {
  const server = await silentServer();
  const started = Date.now();
  const data = await fetchFirst([`${server.url}/meta`, 'http://mirror.local/meta'], {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => '{"ok":1}',
      json: async () => ({ ok: 1 })
    }),
    timeout: 4000
  });
  assert.deepEqual(data, { ok: 1 });
  assert.ok(Date.now() - started < 3000);
  await server.close();
});

test('fetchFirst опрашивает зеркала параллельно, а не по очереди', async () => {
  const server = await silentServer();
  const started = Date.now();
  await assert.rejects(
    () => fetchFirst([`${server.url}/a`, `${server.url}/b`, `${server.url}/c`], { timeout: 500 }),
    /проверено адресов: 3/
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1400, `зеркала опрашивались последовательно: ${elapsed} мс`);
  await server.close();
});

test('fetchFirst берёт первый ответивший адрес', async () => {
  const server = await silentServer();
  const fetchImpl = (url) =>
    String(url).includes('good')
      ? Promise.resolve({ ok: true, status: 200, json: async () => ({ mirror: 'good' }), text: async () => '{}' })
      : fetch(url, { signal: arguments[1] && arguments[1].signal });
  const data = await fetchFirst([`${server.url}/bad`, 'https://good.mirror/x'], { fetchImpl, timeout: 3000 });
  assert.deepEqual(data, { mirror: 'good' });
  await server.close();
});

test('fetchWithTimeout отдаёт HttpError с кодом', async () => {
  const fetchImpl = async () => ({ ok: false, status: 503, text: async () => '' });
  await assert.rejects(
    () => fetchWithTimeout('https://meta.fabricmc.net/v2/versions/loader', { fetchImpl, timeout: 500 }),
    (err) => {
      assert.ok(err instanceof HttpError);
      assert.equal(err.status, 503);
      return true;
    }
  );
});

test('Versions.list не висит на молчащем манифесте', async () => {
  const server = await silentServer();
  const versions = new Versions({
    cacheDir: tmpDir(),
    fetchImpl: fetch,
    manifestUrls: [`${server.url}/version_manifest_v2.json`],
    timeout: 400
  });
  const started = Date.now();
  await assert.rejects(() => versions.list(), /не ответил|VPN/);
  assert.ok(Date.now() - started < 4000, `list() завис: ${Date.now() - started} мс`);
  await server.close();
});

test('listFabricLoaders не висит и объясняет ошибку', async () => {
  const server = await silentServer();
  const base = tmpDir();
  // Оба зеркала Fabric указывают на молчащий сервер.
  const loaders = new Loaders({
    cacheDir: base,
    librariesDir: path.join(base, 'libs'),
    timeout: 400,
    fetchImpl: (url, opts) =>
      fetch(String(url).replace(/^https:\/\/meta2?\.fabricmc\.net\/v2/, server.url), opts)
  });
  const started = Date.now();
  await assert.rejects(() => loaders.listFabricLoaders('1.21.4'), /Fabric|не ответил|VPN/);
  assert.ok(Date.now() - started < 5000, `listFabricLoaders завис: ${Date.now() - started} мс`);
  await server.close();
});
