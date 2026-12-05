'use strict';

/**
 * Аккаунты: Ely.by (Яндекс-подобный Yggdrasil), произвольный authlib-injector
 * сервер и офлайн-режим. Пароли не сохраняются — только accessToken.
 */
const crypto = require('crypto');
const path = require('path');
const { readJson, writeJson, fileExists } = require('./util');

const ELYBY = {
  id: 'elyby',
  label: 'Ely.by',
  authServer: 'https://authserver.ely.by',
  apiRoot: 'https://authserver.ely.by/api/authlib-injector',
  registerUrl: 'https://ely.by/register',
  website: 'https://ely.by'
};

const OFFLINE = {
  id: 'offline',
  label: 'Без авторизации (офлайн)',
  authServer: null,
  apiRoot: null
};

function offlineUuid(name) {
  const md5 = crypto.createHash('md5').update(`OfflinePlayer:${String(name)}`, 'utf8').digest();
  md5[6] = (md5[6] & 0x0f) | 0x30; // version 3
  md5[8] = (md5[8] & 0x3f) | 0x80; // variant 2
  const hex = md5.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function normalizeUuid(uuid) {
  return String(uuid || '').replace(/-/g, '').toLowerCase();
}

class AuthError extends Error {
  constructor(message, { requires2fa = false, status = 0, code = '' } = {}) {
    super(message);
    this.name = 'AuthError';
    this.requires2fa = requires2fa;
    this.status = status;
    this.code = code;
  }
}

class AuthManager {
  constructor({ dataDir, fetchImpl = fetch }) {
    this.dataDir = dataDir;
    this.fetchImpl = fetchImpl;
    this.accountsFile = path.join(dataDir, 'accounts.json');
    this.tokenFile = path.join(dataDir, 'client_token');
  }

  async getClientToken() {
    try {
      const token = (await require('fs').promises.readFile(this.tokenFile, 'utf8')).trim();
      if (token) return token;
    } catch {
      /* создадим новый */
    }
    const token = crypto.randomBytes(16).toString('hex');
    await writeJson(path.join(this.dataDir, '.keep.json'), {});
    await require('fs').promises.mkdir(this.dataDir, { recursive: true });
    await require('fs').promises.writeFile(this.tokenFile, token, { mode: 0o600 });
    return token;
  }

  async load() {
    const data = await readJson(this.accountsFile, null);
    if (!data || !Array.isArray(data.accounts)) return { activeId: null, accounts: [] };
    return data;
  }

  async save(store) {
    await writeJson(this.accountsFile, store);
    return store;
  }

  async list() {
    const store = await this.load();
    return store.accounts.map(({ accessToken, ...rest }) => ({
      ...rest,
      hasToken: Boolean(accessToken),
      active: rest.id === store.activeId
    }));
  }

  async getActive() {
    const store = await this.load();
    return store.accounts.find((a) => a.id === store.activeId) || null;
  }

  async getAccount(id) {
    const store = await this.load();
    return store.accounts.find((a) => a.id === id) || null;
  }

  async setActive(id) {
    const store = await this.load();
    if (!store.accounts.some((a) => a.id === id)) throw new Error('Аккаунт не найден');
    store.activeId = id;
    await this.save(store);
    return store.accounts.find((a) => a.id === id);
  }

  async remove(id) {
    const store = await this.load();
    const account = store.accounts.find((a) => a.id === id);
    store.accounts = store.accounts.filter((a) => a.id !== id);
    if (store.activeId === id) store.activeId = store.accounts[0] ? store.accounts[0].id : null;
    await this.save(store);
    return account;
  }

  async upsert(account) {
    const store = await this.load();
    const index = store.accounts.findIndex((a) => a.id === account.id);
    if (index >= 0) store.accounts[index] = { ...store.accounts[index], ...account };
    else store.accounts.push(account);
    store.activeId = account.id;
    await this.save(store);
    return account;
  }

  buildAccount({ mode, profile, accessToken, clientToken, authServer, user, extra = {} }) {
    const id = `${mode}:${normalizeUuid(profile.id)}`;
    return {
      id,
      mode,
      username: profile.name,
      uuid: profile.id,
      accessToken: accessToken || null,
      clientToken,
      authServer: authServer || null,
      user: user || null,
      createdAt: Date.now(),
      ...extra
    };
  }

  async request(url, body, { method = 'POST' } = {}) {
    const res = await this.fetchImpl(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'MatronixLauncher/2.0'
      },
      body: body ? JSON.stringify(body) : undefined
    });
    let data = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { errorMessage: text };
      }
    }
    if (!res.ok) {
      const message = (data && (data.errorMessage || data.error)) || `HTTP ${res.status}`;
      const requires2fa = /two factor|2fa/i.test(message);
      throw new AuthError(message, { requires2fa, status: res.status, code: data && data.error });
    }
    return data || {};
  }

  /**
   * Вход. Для Ely.by и custom — Yggdrasil authenticate.
   * @param {{mode:string, username:string, password?:string, otp?:string, authServer?:string}} creds
   */
  async login(creds) {
    const mode = creds.mode || 'elyby';
    const clientToken = await this.getClientToken();

    if (mode === 'offline') {
      const name = String(creds.username || '').trim();
      if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
        throw new AuthError('Ник должен быть 3–16 символов: латиница, цифры и подчёркивание');
      }
      const account = this.buildAccount({
        mode: 'offline',
        profile: { id: offlineUuid(name), name },
        clientToken,
        extra: { type: 'offline' }
      });
      return this.upsert(account);
    }

    const authServer = mode === 'custom' ? String(creds.authServer || '').replace(/\/+$/, '') : ELYBY.authServer;
    if (!authServer) throw new AuthError('Укажите адрес auth-сервера');
    if (!creds.username || !creds.password) throw new AuthError('Введите логин и пароль');

    const payload = {
      username: String(creds.username),
      password: creds.otp ? `${creds.password}:${creds.otp}` : String(creds.password),
      clientToken,
      requestUser: true
    };

    let data;
    try {
      data = await this.request(`${authServer}/auth/authenticate`, payload);
    } catch (err) {
      if (err instanceof AuthError && err.requires2fa) {
        throw new AuthError('Аккаунт защищён двухфакторной авторизацией. Введите код из приложения.', {
          requires2fa: true,
          status: err.status,
          code: err.code
        });
      }
      if (err instanceof AuthError && /invalid credentials/i.test(err.message)) {
        throw new AuthError('Неверный логин или пароль', { status: err.status, code: err.code });
      }
      if (err instanceof AuthError) throw err;
      throw new AuthError(`Нет связи с ${authServer}: ${err.message}`);
    }

    const profile = data.selectedProfile || (data.availableProfiles || [])[0];
    if (!profile) throw new AuthError('Сервер авторизации не вернул игровой профиль');

    const account = this.buildAccount({
      mode: mode === 'custom' ? 'custom' : 'elyby',
      profile,
      accessToken: data.accessToken,
      clientToken: data.clientToken || clientToken,
      authServer,
      user: data.user || null,
      extra: { type: 'online', profiles: data.availableProfiles || [] }
    });
    return this.upsert(account);
  }

  /** Проверка токена; false — токен недействителен. */
  async validate(account) {
    if (!account || account.mode === 'offline' || !account.accessToken || !account.authServer) return true;
    try {
      await this.request(`${account.authServer}/auth/validate`, { accessToken: account.accessToken });
      return true;
    } catch {
      return false;
    }
  }

  /** Обновление сессии. Возвращает обновлённый аккаунт. */
  async refresh(account) {
    if (!account || account.mode === 'offline' || !account.accessToken) return account;
    const clientToken = account.clientToken || (await this.getClientToken());
    const data = await this.request(`${account.authServer}/auth/refresh`, {
      accessToken: account.accessToken,
      clientToken,
      requestUser: true
    });
    if (!data.accessToken) throw new AuthError('Сервер не вернул новый accessToken');
    const updated = {
      ...account,
      accessToken: data.accessToken,
      clientToken: data.clientToken || clientToken,
      user: data.user || account.user
    };
    if (data.selectedProfile) {
      updated.username = data.selectedProfile.name;
      updated.uuid = data.selectedProfile.id;
    }
    return this.upsert(updated);
  }

  /** Гарантирует рабочий токен перед запуском игры. */
  async ensureValid(accountId) {
    const account = accountId ? await this.getAccount(accountId) : await this.getActive();
    if (!account) throw new AuthError('Аккаунт не выбран');
    if (account.mode === 'offline') return account;
    const ok = await this.validate(account);
    if (ok) return account;
    return this.refresh(account);
  }

  /** Выход: инвалидирует сессию на сервере и удаляет аккаунт локально. */
  async logout(id) {
    const account = id ? await this.getAccount(id) : await this.getActive();
    if (!account) return { ok: true };
    if (account.mode !== 'offline' && account.accessToken && account.authServer) {
      try {
        await this.request(`${account.authServer}/auth/invalidate`, {
          accessToken: account.accessToken,
          clientToken: account.clientToken
        });
      } catch {
        /* сервер мог не ответить — локально всё равно выходим */
      }
    }
    await this.remove(account.id);
    return { ok: true };
  }

  /** JSON-профиль для authlib-injector (API root) — используется для логов/диагностики. */
  async describeAuth(account) {
    if (!account || account.mode === 'offline') return null;
    return {
      authServer: account.authServer,
      apiRoot: account.authServer === ELYBY.authServer ? ELYBY.apiRoot : account.authServer,
      injectorTarget: account.authServer === ELYBY.authServer ? ELYBY.authServer : account.authServer
    };
  }

  static getProviders() {
    return [
      { id: 'elyby', label: 'Ely.by', registerUrl: ELYBY.registerUrl, website: ELYBY.website, needsCredentials: true },
      { id: 'custom', label: 'Другой authlib-injector сервер', needsCredentials: true, needsServer: true },
      { id: 'offline', label: 'Без авторизации', needsCredentials: false }
    ];
  }
}

module.exports = { AuthManager, AuthError, offlineUuid, normalizeUuid, ELYBY, OFFLINE };
