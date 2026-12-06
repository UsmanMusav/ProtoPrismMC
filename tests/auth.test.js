'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { AuthManager, AuthError, offlineUuid } = require('../electron/core/auth');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ml-auth-'));
}

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (body === undefined ? '' : JSON.stringify(body))
  };
}

function mockFetch(routes, log = []) {
  return async (url, options = {}) => {
    log.push({ url, body: options.body ? JSON.parse(options.body) : null });
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!key) return response(404, { error: 'NotFound' });
    return routes[key](url, options);
  };
}

// fetchWithTimeout читает тело через text()/json() у ответа — мок это поддерживает.

test('офлайн-UUID стабилен и совпадает с форматом Java UUID.nameUUIDFromBytes', () => {
  const uuid = offlineUuid('Notch');
  // Известное значение из Java: UUID.nameUUIDFromBytes("OfflinePlayer:Notch")
  assert.equal(uuid, 'b50ad385-829d-3141-a216-7e7d7539ba7f');
  assert.equal(offlineUuid('Notch'), uuid);
  assert.notEqual(offlineUuid('notch'), uuid);
});

test('офлайн-вход сохраняет аккаунт без токена', async () => {
  const dir = tmpDir();
  const auth = new AuthManager({ dataDir: dir, fetchImpl: mockFetch({}) });
  const account = await auth.login({ mode: 'offline', username: 'Steve' });
  assert.equal(account.mode, 'offline');
  assert.equal(account.username, 'Steve');
  assert.equal(account.accessToken, null);
  const list = await auth.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].active, true);
  assert.equal(list[0].hasToken, false);
});

test('офлайн-вход валидирует ник', async () => {
  const auth = new AuthManager({ dataDir: tmpDir(), fetchImpl: mockFetch({}) });
  await assert.rejects(() => auth.login({ mode: 'offline', username: 'a' }), /3–16/);
  await assert.rejects(() => auth.login({ mode: 'offline', username: 'никнейм' }), /3–16/);
});

test('вход Ely.by: токен сохраняется, пароль — нет', async () => {
  const dir = tmpDir();
  const calls = [];
  const fetchImpl = mockFetch({
    'https://authserver.ely.by/auth/authenticate': () => response(200, {
      accessToken: 'access-123',
      clientToken: 'client-456',
      selectedProfile: { id: '7c2b1e22a1b44de4aa77f1e32e5cb2a1', name: 'ProtoPrism' },
      availableProfiles: [{ id: '7c2b1e22a1b44de4aa77f1e32e5cb2a1', name: 'ProtoPrism' }],
      user: { id: 'u1', username: 'protoprism@example.com' }
    })
  }, calls);
  const auth = new AuthManager({ dataDir: dir, fetchImpl });
  const account = await auth.login({ mode: 'elyby', username: 'protoprism@example.com', password: 'secret' });

  assert.equal(account.mode, 'elyby');
  assert.equal(account.username, 'ProtoPrism');
  assert.equal(account.accessToken, 'access-123');
  assert.equal(account.authServer, 'https://authserver.ely.by');

  const stored = fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8');
  assert.ok(stored.includes('access-123'), 'токен сохраняется для запуска игры');
  assert.ok(!stored.includes('secret'), 'пароль не сохраняется');
  assert.equal(calls[0].body.password, 'secret');
  assert.equal(calls[0].body.requestUser, true);
});

test('2FA: сервер просит код — ошибка помечена requires2fa, затем вход с password:otp', async () => {
  const dir = tmpDir();
  let attempt = 0;
  const calls = [];
  const fetchImpl = mockFetch({
    'https://authserver.ely.by/auth/authenticate': () => {
      attempt++;
      if (attempt === 1) return response(401, { error: 'ForbiddenOperationException', errorMessage: 'Account protected with two factor auth.' });
      return response(200, {
        accessToken: 'access-2fa',
        clientToken: 'c',
        selectedProfile: { id: 'a'.repeat(32), name: 'TwoFactor' }
      });
    }
  }, calls);
  const auth = new AuthManager({ dataDir: dir, fetchImpl });

  await assert.rejects(
    () => auth.login({ mode: 'elyby', username: 'tf', password: 'pass' }),
    (err) => err instanceof AuthError && err.requires2fa === true
  );

  const account = await auth.login({ mode: 'elyby', username: 'tf', password: 'pass', otp: '123456' });
  assert.equal(account.username, 'TwoFactor');
  assert.equal(calls[1].body.password, 'pass:123456');
});

test('неверный пароль даёт понятное сообщение', async () => {
  const fetchImpl = mockFetch({
    'https://authserver.ely.by/auth/authenticate': () => response(401, { error: 'ForbiddenOperationException', errorMessage: 'Invalid credentials. Invalid username or password.' })
  });
  const auth = new AuthManager({ dataDir: tmpDir(), fetchImpl });
  await assert.rejects(() => auth.login({ mode: 'elyby', username: 'x', password: 'y' }), /Неверный логин или пароль/);
});

test('ensureValid обновляет истёкший токен через refresh', async () => {
  const dir = tmpDir();
  const calls = [];
  const fetchImpl = mockFetch({
    'https://authserver.ely.by/auth/validate': () => response(403, { error: 'ForbiddenOperationException', errorMessage: 'Token expired' }),
    'https://authserver.ely.by/auth/refresh': () => response(200, { accessToken: 'fresh-token', clientToken: 'c' })
  }, calls);
  const auth = new AuthManager({ dataDir: dir, fetchImpl });
  await auth.save({
    activeId: 'elyby:x',
    accounts: [{
      id: 'elyby:x',
      mode: 'elyby',
      username: 'Old',
      uuid: 'x',
      accessToken: 'expired',
      clientToken: 'c',
      authServer: 'https://authserver.ely.by'
    }]
  });

  const account = await auth.ensureValid();
  assert.equal(account.accessToken, 'fresh-token');
  assert.ok(calls.some((c) => c.url.endsWith('/auth/refresh')));
});

test('custom authlib-injector сервер используется как есть', async () => {
  const calls = [];
  const fetchImpl = mockFetch({
    'https://auth.example.org/auth/authenticate': () => response(200, {
      accessToken: 't',
      selectedProfile: { id: 'b'.repeat(32), name: 'Custom' }
    })
  }, calls);
  const auth = new AuthManager({ dataDir: tmpDir(), fetchImpl });
  const account = await auth.login({ mode: 'custom', authServer: 'https://auth.example.org/', username: 'u', password: 'p' });
  assert.equal(account.mode, 'custom');
  assert.equal(account.authServer, 'https://auth.example.org');
  assert.ok(calls[0].url.startsWith('https://auth.example.org/auth/authenticate'));
});

test('logout инвалидирует токен и удаляет аккаунт', async () => {
  const calls = [];
  const fetchImpl = mockFetch({
    'https://authserver.ely.by/auth/invalidate': () => response(204, undefined)
  }, calls);
  const auth = new AuthManager({ dataDir: tmpDir(), fetchImpl });
  await auth.save({
    activeId: 'elyby:y',
    accounts: [{ id: 'elyby:y', mode: 'elyby', username: 'Y', uuid: 'y', accessToken: 'tok', clientToken: 'c', authServer: 'https://authserver.ely.by' }]
  });
  await auth.logout('elyby:y');
  assert.equal((await auth.list()).length, 0);
  assert.ok(calls.some((c) => c.url.endsWith('/auth/invalidate')));
});
