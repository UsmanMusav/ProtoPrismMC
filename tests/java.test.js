'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { Downloads, javaPlatformKey } = require('../electron/core/downloads');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ml-java-'));
}

test('javaPlatformKey соответствует ключам Mojang', () => {
  assert.equal(javaPlatformKey('win32', 'x64'), 'windows-x64');
  assert.equal(javaPlatformKey('win32', 'ia32'), 'windows-x86');
  assert.equal(javaPlatformKey('darwin', 'arm64'), 'mac-os-arm64');
  assert.equal(javaPlatformKey('darwin', 'x64'), 'mac-os');
  assert.equal(javaPlatformKey('linux', 'x64'), 'linux');
  assert.equal(javaPlatformKey('linux', 'arm64'), 'linux-arm64');
});

test('ensureJava выбирает нужную мажорную версию и скачивает файлы', async () => {
  const base = tmpDir();
  const binary = Buffer.from('fake-java-binary');
  const sha = crypto.createHash('sha1').update(binary).digest('hex');

  const manifest = {
    files: {
      'bin/java': { type: 'file', executable: true, downloads: { raw: { url: 'https://files.example.com/bin/java', sha1: sha } } },
      'lib/modules': { type: 'file', executable: false, downloads: { raw: { url: 'https://files.example.com/lib/modules', sha1: sha } } },
      'bin': { type: 'directory' }
    }
  };

  const all = {
    'linux': {
      'java-runtime-gamma': [
        { version: { name: '17.0.8' }, manifest: { url: 'https://meta.example.com/17.json' } }
      ],
      'java-runtime-delta': [
        { version: { name: '21.0.1' }, manifest: { url: 'https://meta.example.com/21.json' } }
      ]
    }
  };

  const fetchImpl = async (url) => {
    if (url.includes('all.json')) return { ok: true, json: async () => all };
    if (url.endsWith('21.json')) return { ok: true, json: async () => manifest };
    if (url.startsWith('https://files.example.com/')) return { ok: true, arrayBuffer: async () => binary };
    return { ok: false, status: 404, json: async () => ({}) };
  };

  // Подменяем скачивание, чтобы не ходить в сеть.
  const originalFetch = global.fetch;
  global.fetch = async (url) => ({
    ok: true,
    headers: { get: () => String(binary.length) },
    body: (async function* () {
      yield binary;
    })(),
    arrayBuffer: async () => binary
  });

  try {
    const downloads = new Downloads({ cacheDir: base, librariesDir: path.join(base, 'libs'), assetsDir: path.join(base, 'assets'), platform: 'linux', fetchImpl });
    const events = [];
    const javaPath = await downloads.ensureJava('21', { runtimeDir: path.join(base, 'java'), onProgress: (e) => events.push(e) });
    assert.ok(javaPath.includes('bin/java'));
    assert.ok(fs.existsSync(javaPath));
    assert.equal(fs.readFileSync(javaPath, 'utf8'), 'fake-java-binary');
    assert.equal(fs.statSync(javaPath).mode & 0o111, 0o111, 'бинарник исполняемый');
    assert.ok(events.some((e) => e.phase === 'java' && e.total === 2), 'прогресс по файлам');

    // Повторный вызов не качает заново.
    const again = await downloads.ensureJava('21', { runtimeDir: path.join(base, 'java') });
    assert.equal(again, javaPath);
  } finally {
    global.fetch = originalFetch;
  }
});

test('ensureJava без сети просит указать путь вручную', async () => {
  const downloads = new Downloads({
    cacheDir: tmpDir(),
    librariesDir: tmpDir(),
    assetsDir: tmpDir(),
    platform: 'linux',
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) })
  });
  await assert.rejects(() => downloads.ensureJava('21', { runtimeDir: tmpDir() }), /Укажите путь к Java/);
});
