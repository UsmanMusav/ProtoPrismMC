'use strict';

/**
 * Логика интерфейса. Работает через window.protoprism (electron/preload.js)
 * или через window.protoprismMock (scripts/preview-server.js) для предпросмотра в браузере.
 */
const api = window.protoprism;
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  versions: [],
  instances: [],
  accounts: [],
  settings: null,
  activeInstanceId: null,
  modsInstanceId: null,
  authMode: 'elyby',
  loading: false,
  installedMods: []
};

/* ---------------- Утилиты ---------------- */

function toast(message, type = '') {
  const el = $('#toast');
  el.textContent = message;
  el.className = `toast ${type}`;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 4200);
}

function logLine(line, cls = '') {
  const consoleEl = $('#console');
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = `${line}\n`;
  consoleEl.appendChild(span);
  consoleEl.scrollTop = consoleEl.scrollHeight;
}

async function call(promise, fallbackError = 'Неизвестная ошибка') {
  const res = await promise;
  if (!res || res.ok === false) {
    const error = (res && res.error) || fallbackError;
    throw Object.assign(new Error(error), { requires2fa: res && res.requires2fa });
  }
  return res.data;
}

function showPage(name) {
  $$('.page').forEach((p) => p.classList.remove('active'));
  const page = document.getElementById(`page-${name}`);
  if (page) page.classList.add('active');
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === name));
  if (name === 'mods') {
    refreshInstalledMods();
  }
}

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loaderLabel(loader) {
  return { vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt' }[loader] || loader;
}

function timeAgo(timestamp) {
  if (!timestamp) return 'ещё не запускалась';
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'вчера' : `${days} дн назад`;
}

/* ---------------- Навигация ---------------- */

$$('.nav-item').forEach((btn) => btn.addEventListener('click', () => showPage(btn.dataset.page)));
$$('[data-goto]').forEach((btn) => btn.addEventListener('click', () => showPage(btn.dataset.goto)));

/* ---------------- Аккаунты ---------------- */

function accountTypeLabel(account) {
  if (!account) return '—';
  if (account.mode === 'offline') return 'Офлайн-режим';
  if (account.mode === 'elyby') return 'Ely.by';
  return 'Внешний сервер';
}

function renderAccounts() {
  const list = $('#accounts-list');
  const active = state.accounts.find((a) => a.active) || state.accounts[0] || null;
  state.activeAccount = active;

  if (active) {
    $('#sidebar-name').textContent = active.username;
    $('#sidebar-type').textContent = accountTypeLabel(active);
    $('#sidebar-avatar').textContent = active.username.slice(0, 1).toUpperCase();
    if (state.skin && state.skin.skin) {
      $('#sidebar-avatar').style.backgroundImage = `url("${state.skin.skin}")`;
    } else {
      $('#sidebar-avatar').style.backgroundImage = '';
    }
  } else {
    $('#sidebar-name').textContent = 'Не выполнен вход';
    $('#sidebar-type').textContent = 'Нажмите ⇄ или «Аккаунт»';
    $('#sidebar-avatar').textContent = '?';
    $('#sidebar-avatar').style.backgroundImage = '';
  }

  if (!state.accounts.length) {
    list.innerHTML = '<div class="empty">Пока нет аккаунтов.<br><span class="small">Войдите через Ely.by или создайте офлайн-профиль.</span></div>';
  } else {
    list.innerHTML = state.accounts.map((account) => `
      <div class="account-item ${account.active ? 'active' : ''}" data-account="${escapeHtml(account.id)}">
        <div class="avatar">${escapeHtml(account.username.slice(0, 1).toUpperCase())}</div>
        <div class="instance-info">
          <div class="instance-title">${escapeHtml(account.username)}</div>
          <div class="instance-sub">${escapeHtml(accountTypeLabel(account))}${account.authServer ? ` · ${escapeHtml(account.authServer.replace(/^https?:\/\//, ''))}` : ''}</div>
        </div>
        ${account.active ? '<span class="badge">активен</span>' : `<button class="btn ghost" data-use-account="${escapeHtml(account.id)}">Выбрать</button>`}
        <button class="icon-btn" data-remove-account="${escapeHtml(account.id)}" title="Выйти">✕</button>
      </div>
    `).join('');
  }

  $$('[data-use-account]').forEach((btn) => btn.addEventListener('click', async () => {
    try {
      await call(api.auth.setActive(btn.dataset.useAccount));
      await loadAccounts();
      toast('Аккаунт выбран', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }));

  $$('[data-remove-account]').forEach((btn) => btn.addEventListener('click', async () => {
    try {
      await call(api.auth.logout(btn.dataset.removeAccount));
      await loadAccounts();
      toast('Аккаунт удалён');
    } catch (err) {
      toast(err.message, 'error');
    }
  }));

  updatePlayAvailability();
}

async function loadAccounts() {
  try {
    state.accounts = await call(api.auth.list());
    const active = state.accounts.find((a) => a.active) || state.accounts[0] || null;
    state.account = active || null;
    state.skin = null;
    if (active) {
      try {
        state.skin = await call(api.auth.skin(active.uuid));
      } catch {
        state.skin = null;
      }
    }
    renderAccounts();
  } catch (err) {
    console.error(err);
  }
}

function setAuthMode(mode) {
  state.authMode = mode;
  $$('#auth-tabs .tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.mode === mode));
  $('#auth-server-row').hidden = mode !== 'custom';
  $('#password-row').hidden = mode === 'offline';
  $('#otp-row').hidden = mode !== 'elyby';
  $('#username-label').textContent = mode === 'offline' ? 'Ник в игре' : 'Логин или e-mail';
  $('#login-username').placeholder = mode === 'offline' ? '3–16 символов, латиница' : 'Введите логин или e-mail';
  $('#btn-login').textContent = mode === 'offline' ? 'Создать офлайн-профиль' : 'Войти';
  $('#auth-hint').innerHTML = mode === 'offline'
    ? 'Офлайн-профиль подходит для одиночной игры и серверов с <code>online-mode=false</code>.'
    : 'Нет аккаунта? <a href="https://ely.by/register" target="_blank" rel="noopener">Зарегистрируйтесь на Ely.by</a>. Пароль не сохраняется — только токен сессии.';
  $('#login-error').textContent = '';
}

$$('#auth-tabs .tab').forEach((tab) => tab.addEventListener('click', () => setAuthMode(tab.dataset.mode)));

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btn-login');
  const errorEl = $('#login-error');
  const creds = {
    mode: state.authMode,
    username: $('#login-username').value.trim(),
    password: $('#login-password').value,
    otp: $('#login-otp').value.trim(),
    authServer: $('#auth-server-url').value.trim()
  };

  if (!creds.username) {
    errorEl.textContent = state.authMode === 'offline' ? 'Введите ник' : 'Введите логин';
    return;
  }
  if (state.authMode !== 'offline' && !creds.password) {
    errorEl.textContent = 'Введите пароль';
    return;
  }

  btn.disabled = true;
  errorEl.textContent = 'Подключение...';
  try {
    await call(api.auth.login(creds), 'Не удалось войти');
    errorEl.textContent = '';
    $('#login-password').value = '';
    $('#login-otp').value = '';
    await loadAccounts();
    toast('Вход выполнен', 'success');
  } catch (err) {
    if (err.requires2fa) {
      $('#otp-row').hidden = false;
      errorEl.textContent = 'Нужен код 2FA — введите его и повторите вход';
    } else {
      errorEl.textContent = err.message;
    }
  } finally {
    btn.disabled = false;
  }
});

$('#sidebar-switch').addEventListener('click', () => showPage('account'));

/* ---------------- Версии ---------------- */

async function loadVersions(force = false) {
  try {
    const data = await call(api.versions.list({ force }));
    state.versions = data.versions;
    $('#stat-versions').textContent = data.versions.length;
    const options = data.versions.map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.id)}${v.latest ? ' · latest' : ''}</option>`).join('');
    $('#quick-version').innerHTML = options;
    $('#create-version').innerHTML = options;
    if (data.latest) $('#quick-version').value = data.latest;
    if (!state.versions.length) {
      $('#launch-status').textContent = 'Не удалось получить список версий — проверьте интернет';
    }
  } catch (err) {
    toast(`Версии: ${err.message}`, 'error');
    logLine(`[ошибка] ${err.message}`, 'err');
  }
}

$('#btn-refresh-versions').addEventListener('click', async () => {
  toast('Обновляю список версий...');
  await loadVersions(true);
  await loadInstances();
});

/* ---------------- Инстансы ---------------- */

function instanceChips(instance) {
  if (!instance) return '';
  const chips = [
    `<span class="chip accent">${escapeHtml(instance.version)}</span>`,
    `<span class="badge ${escapeHtml(instance.loader)}">${escapeHtml(loaderLabel(instance.loader))}${instance.loaderVersion ? ` ${escapeHtml(instance.loaderVersion)}` : ''}</span>`,
    `<span class="chip">${instance.modsCount || 0} модов</span>`,
    `<span class="chip">${escapeHtml(instance.memory ? instance.memory.max : '4G')} ОЗУ</span>`
  ];
  return chips.join('');
}

function renderHero() {
  const instance = state.instances.find((i) => i.id === state.activeInstanceId) || state.instances[0] || null;
  if (instance) {
    state.activeInstanceId = instance.id;
    $('#active-instance-name').textContent = instance.name;
    $('#active-instance-chips').innerHTML = instanceChips(instance);
    $('#home-subtitle').textContent = `Последний запуск: ${timeAgo(instance.lastPlayed)}`;
    $('#stat-instances').textContent = state.instances.length;
    const totalMods = state.instances.reduce((sum, i) => sum + (i.modsCount || 0), 0);
    $('#stat-mods').textContent = totalMods;
  } else {
    $('#active-instance-name').textContent = 'Сборка не выбрана';
    $('#active-instance-chips').innerHTML = '<span class="chip">Создайте сборку, чтобы начать</span>';
    $('#stat-instances').textContent = '0';
    $('#stat-mods').textContent = '0';
  }
  updatePlayAvailability();
}

function renderInstances() {
  const grid = $('#instance-grid');
  const recent = $('#recent-instances');
  const select = $('#mods-instance');

  if (!state.instances.length) {
    grid.innerHTML = '<div class="empty">Сборок пока нет. Нажмите «Новая сборка», чтобы создать первую.</div>';
    recent.innerHTML = '<div class="muted small">Здесь появятся ваши сборки.</div>';
    select.innerHTML = '';
    renderHero();
    return;
  }

  grid.innerHTML = state.instances.map((instance) => `
    <div class="instance-card ${instance.id === state.activeInstanceId ? 'selected' : ''}" data-instance="${escapeHtml(instance.id)}">
      <div class="instance-card-head">
        <div class="instance-icon">${escapeHtml(instance.name.slice(0, 1).toUpperCase())}</div>
        <div class="instance-info">
          <h3>${escapeHtml(instance.name)}</h3>
          <div class="instance-sub">${escapeHtml(instance.version)} · ${escapeHtml(loaderLabel(instance.loader))}${instance.loaderVersion ? ' ' + escapeHtml(instance.loaderVersion) : ''}</div>
        </div>
        <span class="badge ${escapeHtml(instance.loader)}">${escapeHtml(loaderLabel(instance.loader))}</span>
      </div>
      <div class="instance-sub">Модов: ${instance.modsCount || 0} · ${escapeHtml(timeAgo(instance.lastPlayed))}</div>
      <div class="instance-actions">
        <button class="btn primary" data-play="${escapeHtml(instance.id)}">Играть</button>
        <button class="btn ghost" data-mods="${escapeHtml(instance.id)}">Моды</button>
        <button class="btn ghost" data-folder="${escapeHtml(instance.id)}">Папка</button>
        <button class="btn ghost" data-edit="${escapeHtml(instance.id)}">Настроить</button>
        <button class="btn ghost" data-delete="${escapeHtml(instance.id)}">Удалить</button>
      </div>
    </div>
  `).join('');

  const sorted = [...state.instances].sort((a, b) => (b.lastPlayed || b.createdAt || 0) - (a.lastPlayed || a.createdAt || 0)).slice(0, 4);
  recent.innerHTML = sorted.map((instance) => `
    <div class="instance-row ${instance.id === state.activeInstanceId ? 'active' : ''}" data-select="${escapeHtml(instance.id)}">
      <div class="instance-icon">${escapeHtml(instance.name.slice(0, 1).toUpperCase())}</div>
      <div class="instance-info">
        <div class="instance-title">${escapeHtml(instance.name)}</div>
        <div class="instance-sub">${escapeHtml(instance.version)} · ${escapeHtml(loaderLabel(instance.loader))} · ${escapeHtml(timeAgo(instance.lastPlayed))}</div>
      </div>
      <button class="btn ghost" data-play="${escapeHtml(instance.id)}">▶</button>
    </div>
  `).join('');

  select.innerHTML = state.instances.map((i) => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)} (${escapeHtml(i.version)})</option>`).join('');
  const known = state.instances.some((i) => i.id === state.modsInstanceId);
  if (!known) state.modsInstanceId = selectedInstanceId();
  if (state.modsInstanceId) select.value = state.modsInstanceId;
  renderModsHint();

  wireInstanceButtons();
  renderHero();
}

function selectedInstanceId() {
  if (state.activeInstanceId && state.instances.some((i) => i.id === state.activeInstanceId)) return state.activeInstanceId;
  return state.instances[0] ? state.instances[0].id : null;
}

function wireInstanceButtons() {
  $$('[data-select]').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('[data-play]')) return;
    state.activeInstanceId = el.dataset.select;
    renderInstances();
  }));

  $$('[data-play]').forEach((btn) => btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    state.activeInstanceId = btn.dataset.play;
    renderHero();
    await play(btn.dataset.play);
  }));

  $$('[data-mods]').forEach((btn) => btn.addEventListener('click', () => {
    state.modsInstanceId = btn.dataset.mods;
    $('#mods-instance').value = btn.dataset.mods;
    showPage('mods');
    refreshInstalledMods();
  }));

  $$('[data-folder]').forEach((btn) => btn.addEventListener('click', async () => {
    try {
      await call(api.instances.openFolder(btn.dataset.folder));
    } catch (err) {
      toast(err.message, 'error');
    }
  }));

  $$('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openEditInstance(btn.dataset.edit)));

  $$('[data-delete]').forEach((btn) => btn.addEventListener('click', async () => {
    const instance = state.instances.find((i) => i.id === btn.dataset.delete);
    if (!instance) return;
    if (!window.confirm(`Удалить сборку «${instance.name}»?`)) return;
    const deleteFiles = window.confirm('Удалить также файлы игры (миры, моды)?\nОК — удалить всё, Отмена — оставить папку.');
    try {
      await call(api.instances.remove(instance.id, { deleteFiles }));
      toast('Сборка удалена');
      await loadInstances();
    } catch (err) {
      toast(err.message, 'error');
    }
  }));
}

async function loadInstances() {
  try {
    state.instances = await call(api.instances.list());
    if (!state.activeInstanceId || !state.instances.some((i) => i.id === state.activeInstanceId)) {
      const last = [...state.instances].sort((a, b) => (b.lastPlayed || b.createdAt || 0) - (a.lastPlayed || a.createdAt || 0))[0];
      state.activeInstanceId = last ? last.id : null;
    }
    renderInstances();
  } catch (err) {
    toast(`Сборки: ${err.message}`, 'error');
  }
}

function openEditInstance(id) {
  const instance = state.instances.find((i) => i.id === id);
  if (!instance) return;
  const name = window.prompt('Название сборки', instance.name);
  if (name === null) return;
  const maxMem = window.prompt('Максимум ОЗУ (например 4G)', instance.memory ? instance.memory.max : '4G');
  if (maxMem === null) return;
  const memory = { ...(instance.memory || {}), max: maxMem };
  call(api.instances.update(id, { name, memory }))
    .then(() => loadInstances().then(() => toast('Сборка обновлена', 'success')))
    .catch((err) => toast(err.message, 'error'));
}

/* ---------------- Создание сборки ---------------- */

async function openCreateModal() {
  $('#create-error').textContent = '';
  $('#create-name').value = '';
  if (!state.versions.length) await loadVersions();
  const latest = state.versions.find((v) => v.latest);
  if (latest) $('#create-version').value = latest.id;
  $('#create-loader').value = 'vanilla';
  $('#create-loader-version').innerHTML = '<option value="">Автоматически</option>';
  resetCreateUi();
  $('#modal-create').hidden = false;
  $('#create-name').focus();
}

function closeCreateModal() {
  $('#modal-create').hidden = true;
}

$('#btn-new-instance').addEventListener('click', openCreateModal);
$('#btn-new-instance-2').addEventListener('click', openCreateModal);
$('#btn-create-cancel').addEventListener('click', () => {
  if (createState.busy) {
    createState.cancelled = true;
    stopCreateTimer();
    createStatus('Отмена…', 'Дожидаемся ответа сервера — сборка останется в списке', 'warn');
    $('#btn-create-cancel').textContent = 'Закрыть';
    return;
  }
  resetCreateUi();
  closeCreateModal();
});
$('#modal-create').addEventListener('click', (e) => {
  if (e.target.id === 'modal-create') closeCreateModal();
});

$('#create-version').addEventListener('change', refreshLoaderVersions);
$('#create-loader').addEventListener('change', refreshLoaderVersions);

async function refreshLoaderVersions() {
  const mcVersion = $('#create-version').value;
  const loader = $('#create-loader').value;
  const select = $('#create-loader-version');
  select.innerHTML = '<option value="">Автоматически</option>';
  if (!mcVersion || loader === 'vanilla') return;
  try {
    const all = await call(api.versions.loaders(mcVersion));
    const list = all[loader] || [];
    select.innerHTML = '<option value="">Автоматически</option>' + list.map((item) => {
      const version = item.version;
      const label = loader === 'forge'
        ? `${version} (${item.channel})`
        : version;
      return `<option value="${escapeHtml(version)}">${escapeHtml(label)}</option>`;
    }).join('');
    if (!list.length) {
      select.innerHTML = '<option value="">Нет доступных версий</option>';
    }
  } catch (err) {
    console.warn(err);
  }
}

/* Прогресс создания сборки: таймер, предупреждения, отмена. */
const createState = {
  busy: false,
  startedAt: 0,
  timer: null,
  label: '',
  hints: [],
  cancelled: false
};

function createStatus(label, hint, kind = '') {
  const box = $('#create-status');
  if (!box) return;
  box.hidden = false;
  box.classList.toggle('warn', kind === 'warn');
  box.classList.toggle('error', kind === 'error');
  if (label) $('#create-status-text').textContent = label;
  if (hint !== undefined) $('#create-status-hint').textContent = hint;
}

function stopCreateTimer() {
  if (createState.timer) {
    clearInterval(createState.timer);
    createState.timer = null;
  }
}

function startCreateTimer() {
  createState.startedAt = Date.now();
  stopCreateTimer();
  const tick = () => {
    const seconds = Math.floor((Date.now() - createState.startedAt) / 1000);
    $('#create-timer').textContent = `${seconds} с`;
    if (seconds === 20) {
      createStatus(null, 'Долго нет ответа от сервера загрузчиков. Если так и останется — включите VPN: Fabric/Forge могут быть недоступны из вашей сети.', 'warn');
    }
  };
  tick();
  createState.timer = setInterval(tick, 1000);
}

function resetCreateUi() {
  createState.busy = false;
  stopCreateTimer();
  $('#create-status').hidden = true;
  $('#create-status').classList.remove('warn', 'error');
  $('#btn-create-ok').disabled = false;
  $('#btn-create-ok').textContent = 'Создать и установить';
  $('#btn-create-cancel').textContent = 'Отмена';
  $('#create-error').textContent = '';
}

$('#btn-create-ok').addEventListener('click', async () => {
  const name = $('#create-name').value.trim();
  const version = $('#create-version').value;
  const loader = $('#create-loader').value;
  const loaderVersion = $('#create-loader-version').value;
  const errorEl = $('#create-error');

  if (!name) {
    errorEl.textContent = 'Введите название сборки';
    return;
  }
  if (!version) {
    errorEl.textContent = 'Выберите версию Minecraft';
    return;
  }

  createState.busy = true;
  createState.cancelled = false;
  errorEl.textContent = '';
  $('#btn-create-ok').disabled = true;
  $('#btn-create-ok').textContent = 'Создаю…';
  $('#btn-create-cancel').textContent = 'Отменить';
  createStatus('Создаю сборку…', 'Папки игры и модов');
  startCreateTimer();

  let instance = null;
  try {
    instance = await call(api.instances.create({ name, version, loader, loaderVersion }), 'Не удалось создать сборку');

    if (createState.cancelled) {
      // Пользователь отменил на этапе загрузчика — сборка уже создана, это нормально.
      await loadInstances();
      state.activeInstanceId = instance.id;
      return;
    }

    if (loader !== 'vanilla') {
      const label = loaderLabel(loader);
      $('#btn-create-ok').textContent = `Устанавливаю ${label}…`;
      createStatus(`Устанавливаю ${label}…`, `Скачиваю профиль ${label} для Minecraft ${version}`);
      await call(api.instances.installLoader(instance.id), `Не удалось установить ${label}`);
    }

    state.activeInstanceId = instance.id;
    await loadInstances();
    resetCreateUi();
    closeCreateModal();
    toast(`Сборка «${name}» готова`, 'success');
    showPage('home');
  } catch (err) {
    stopCreateTimer();
    const message = err.message || 'Неизвестная ошибка';
    const looksLikeNetwork = /не ответил|соединиться|недоступ|HTTP|сеть|таймаут|abort|VPN/i.test(message);
    createStatus(
      'Не удалось завершить',
      looksLikeNetwork
        ? 'Похоже на проблему с сетью. Попробуйте VPN/DNS или повторите позже.'
        : 'Подробности ниже',
      'error'
    );
    errorEl.textContent = message;
    $('#btn-create-ok').textContent = 'Повторить';
    if (createState.cancelled) {
      errorEl.textContent = 'Отменено.';
    }
    logLine(`[сборка] ${message}`, 'err');
    $('#btn-create-ok').disabled = false;
    $('#btn-create-cancel').textContent = 'Закрыть';
    createState.busy = false;
    // Если сборка уже создана, но загрузчик не встал — перечитываем список.
    await loadInstances();
    return;
  }

  createState.busy = false;
});

$('#btn-quick-create').addEventListener('click', async () => {
  const version = $('#quick-version').value;
  const loader = $('#quick-loader').value;
  const name = `${loaderLabel(loader)} ${version}`;
  const button = $('#btn-quick-create');
  const label = loaderLabel(loader);

  // Быстрое создание тоже не «молчит»: кнопка показывает этап и блокируется.
  button.disabled = true;
  button.textContent = loader === 'vanilla' ? 'Создаю…' : `Устанавливаю ${label}…`;
  try {
    const instance = await call(api.instances.create({ name, version, loader }));
    if (loader !== 'vanilla') await call(api.instances.installLoader(instance.id));
    state.activeInstanceId = instance.id;
    await loadInstances();
    toast('Готова сборка ' + name, 'success');
  } catch (err) {
    toast(err.message || 'Не удалось создать сборку', 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Создать сборку';
  }
});

/* ---------------- Запуск игры ---------------- */

function updatePlayAvailability() {
  const playBtn = $('#btn-play');
  const hasInstance = Boolean(selectedInstanceId());
  playBtn.disabled = !hasInstance || state.loading;
  if (!hasInstance) {
    $('#launch-status').textContent = 'Создайте сборку, чтобы начать';
  }
}

async function play(instanceId) {
  const id = instanceId || selectedInstanceId();
  if (!id || state.loading) return;
  state.loading = true;
  const playBtn = $('#btn-play');
  playBtn.disabled = true;
  $('#btn-play-text').textContent = 'ЗАПУСК...';
  $('#progress-wrap').hidden = false;
  $('#progress-fill').style.width = '0%';
  $('#progress-text').textContent = '0%';
  $('#launch-status').textContent = 'Проверяем аккаунт и файлы...';
  logLine(`[launcher] Запуск сборки ${id}`);

  try {
    const result = await call(api.launcher.play({ instanceId: id }));
    logLine(`[launcher] Игра запущена, pid ${result.pid}`, 'ok');
    $('#launch-status').textContent = `Игра запущена (pid ${result.pid})`;
    $('#btn-kill').hidden = false;
  } catch (err) {
    $('#launch-status').textContent = `Ошибка: ${err.message}`;
    logLine(`[ошибка] ${err.message}`, 'err');
    toast(err.message, 'error');
    updatePlayAvailability();
  } finally {
    state.loading = false;
    $('#btn-play-text').textContent = 'ИГРАТЬ';
    // Кнопка остаётся заблокированной, пока игра работает (событие game-state снимет блок).
    let status = null;
    try {
      status = await api.launcher.status();
    } catch {
      status = null;
    }
    const running = Boolean(status && status.ok && status.data && status.data.running);
    playBtn.disabled = Boolean(running);
    if (!running) updatePlayAvailability();
  }
}

$('#btn-play').addEventListener('click', () => play());
$('#btn-kill').addEventListener('click', async () => {
  try {
    const res = await call(api.launcher.kill());
    toast(res.killed ? 'Игра остановлена' : 'Игра не запущена');
  } catch (err) {
    toast(err.message, 'error');
  }
});
$('#btn-clear-log').addEventListener('click', () => ($('#console').textContent = ''));

/* ---------------- Моды ---------------- */

$('#mods-instance').addEventListener('change', (e) => {
  state.modsInstanceId = e.target.value;
  renderModsHint();
  refreshInstalledMods();
});

function currentModsInstance() {
  return state.instances.find((i) => i.id === state.modsInstanceId) || null;
}

/** Подсказка, если в выбранной сборке моды не загрузятся. */
function renderModsHint() {
  const hint = $('#mods-hint');
  if (!hint) return;
  const instance = currentModsInstance();
  if (instance && instance.loader === 'vanilla') {
    hint.textContent = 'В ванильной сборке моды не загрузятся: выберите сборку с Fabric/Forge или создайте её на странице «Сборки».';
    hint.hidden = false;
  } else {
    hint.hidden = true;
  }
}

async function searchMods(query) {
  const q = query !== undefined ? query : $('#mods-query').value.trim();
  const instance = currentModsInstance();
  const source = $('#mods-source').value;
  const loader = $('#mods-loader').value || (instance && instance.loader !== 'vanilla' ? instance.loader : '') || undefined;
  const container = $('#mods-results');

  if (!q) {
    toast('Введите название мода');
    return;
  }

  container.innerHTML = '<div class="empty">Ищу моды...</div>';
  try {
    const params = { query: q, version: instance ? instance.version : undefined, loader };
    const data = source === 'curseforge'
      ? await call(api.mods.searchCurseForge(params))
      : await call(api.mods.search(params));

    if (data.requiresKey) {
      container.innerHTML = `<div class="empty">${escapeHtml(data.message)}<br><span class="small">Настройки → CurseForge API-ключ</span></div>`;
      return;
    }
    if (!data.mods.length) {
      container.innerHTML = '<div class="empty">Ничего не нашлось. Попробуйте другой запрос или версию игры.</div>';
      return;
    }

    container.innerHTML = data.mods.map((mod) => `
      <div class="mod-card">
        <img class="mod-icon" src="${escapeHtml(mod.icon || '')}" alt="" onerror="this.style.visibility='hidden'" />
        <div>
          <div class="mod-title">${escapeHtml(mod.name)} ${mod.downloads ? `<span class="tag">${formatNumber(mod.downloads)} загрузок</span>` : ''}</div>
          <div class="mod-desc">${escapeHtml(mod.description || '')}</div>
          <div class="mod-tags">
            ${(mod.loaders || []).slice(0, 4).map((l) => `<span class="tag">${escapeHtml(l)}</span>`).join('')}
            ${(mod.gameVersions || []).slice(-3).map((v) => `<span class="tag">${escapeHtml(v)}</span>`).join('')}
          </div>
        </div>
        <div class="mod-side">
          <button class="btn primary" data-install-mod="${escapeHtml(mod.id)}" data-source="${escapeHtml(mod.source)}">Установить</button>
          ${mod.url ? `<a class="link" href="${escapeHtml(mod.url)}" target="_blank" rel="noopener">страница мода</a>` : ''}
        </div>
      </div>
    `).join('');

    $$('[data-install-mod]').forEach((btn) => btn.addEventListener('click', async () => {
      const instance = currentModsInstance();
      if (!instance) {
        toast('Сначала выберите сборку', 'error');
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Установка...';
      try {
        const result = await call(api.mods.install({ instanceId: instance.id, projectId: btn.dataset.installMod, source: btn.dataset.source }));
        btn.textContent = 'Установлено';
        toast(`Установлено: ${(result.files || []).join(', ')}`, 'success');
        if (result.missingDependencies && result.missingDependencies.length) {
          toast(`Не установлены зависимости: ${result.missingDependencies.join(', ')}`, 'error');
        }
        await refreshInstalledMods();
        await loadInstances();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Установить';
        toast(err.message, 'error');
      }
    }));
  } catch (err) {
    container.innerHTML = `<div class="empty">Ошибка: ${escapeHtml(err.message)}</div>`;
  }
}

function formatNumber(value) {
  const n = Number(value) || 0;
  if (n > 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n > 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

$('#btn-mods-search').addEventListener('click', () => searchMods());
$('#mods-query').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') searchMods();
});
$$('.chip-btn[data-query]').forEach((btn) => btn.addEventListener('click', () => {
  $('#mods-query').value = btn.dataset.query;
  searchMods(btn.dataset.query);
}));

async function refreshInstalledMods() {
  const instance = currentModsInstance();
  const container = $('#installed-mods');
  if (!instance) {
    container.innerHTML = '<div class="muted small">Выберите сборку</div>';
    $('#installed-count').textContent = '0';
    return;
  }
  try {
    const mods = await call(api.mods.installed(instance.id));
    state.installedMods = mods;
    $('#installed-count').textContent = String(mods.length);
    if (!mods.length) {
      container.innerHTML = '<div class="muted small">Моды ещё не установлены</div>';
      return;
    }
    container.innerHTML = mods.map((mod) => `
      <div class="installed-item ${mod.enabled ? '' : 'disabled'}">
        <span title="${escapeHtml(mod.name)}">${escapeHtml(mod.name)}</span>
        <button class="icon-btn" data-toggle-mod="${escapeHtml(mod.name)}" title="${mod.enabled ? 'Отключить' : 'Включить'}">${mod.enabled ? '⏸' : '▶'}</button>
        <button class="icon-btn" data-remove-mod="${escapeHtml(mod.name)}" title="Удалить">✕</button>
      </div>
    `).join('');

    $$('[data-toggle-mod]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await call(api.mods.toggle({ instanceId: currentModsInstance().id, name: btn.dataset.toggleMod }));
        await refreshInstalledMods();
        await loadInstances();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
    $$('[data-remove-mod]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await call(api.mods.remove({ instanceId: currentModsInstance().id, name: btn.dataset.removeMod }));
        await refreshInstalledMods();
        await loadInstances();
        toast('Мод удалён');
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
  } catch (err) {
    container.innerHTML = `<div class="muted small">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------------- Настройки ---------------- */

async function loadSettings() {
  try {
    state.settings = await call(api.settings.get());
    const s = state.settings;
    $('#set-mem-min').value = s.memory ? s.memory.min : '1G';
    $('#set-mem-max').value = s.memory ? s.memory.max : '4G';
    $('#set-java-path').value = s.javaPath || '';
    $('#set-jvm-args').value = s.extraJvmArgs || '';
    $('#set-snapshots').checked = Boolean(s.showSnapshots);
    $('#set-close').checked = Boolean(s.closeLauncherOnPlay);
    $('#set-curseforge').value = s.curseforgeApiKey || '';
  } catch (err) {
    console.warn(err);
  }
}

$('#btn-save-settings').addEventListener('click', async () => {
  const patch = {
    memory: { min: $('#set-mem-min').value.trim() || '1G', max: $('#set-mem-max').value.trim() || '4G' },
    javaPath: $('#set-java-path').value.trim(),
    extraJvmArgs: $('#set-jvm-args').value.trim(),
    showSnapshots: $('#set-snapshots').checked,
    closeLauncherOnPlay: $('#set-close').checked
  };
  try {
    await call(api.settings.set(patch));
    const key = $('#set-curseforge').value.trim();
    if (key && api.mods.setCurseForgeKey) await call(api.mods.setCurseForgeKey(key));
    toast('Настройки сохранены', 'success');
    await loadVersions();
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#btn-select-java').addEventListener('click', async () => {
  try {
    const res = await call(api.app.selectJava());
    if (res.path) $('#set-java-path').value = res.path;
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#btn-open-root').addEventListener('click', async () => {
  try {
    const info = await call(api.app.info());
    await call(api.app.openPath(info.rootDir));
  } catch (err) {
    toast(err.message, 'error');
  }
});

/* ---------------- События от лаунчера ---------------- */

api.on('progress', (data) => {
  const phaseNames = {
    start: 'Подготовка',
    client: 'Клиент Minecraft',
    libraries: 'Библиотеки',
    assets: 'Ресурсы игры',
    'assets-index': 'Индекс ресурсов',
    java: 'Java',
    loader: 'Загрузчик',
    mod: 'Мод',
    'loader-done': 'Загрузчик установлен',
    prepare: 'Подготовка',
    'forge-libraries': 'Библиотеки Forge',
    'forge-processors': 'Обработка Forge',
    'forge-installer': 'Загрузка Forge',
    'forge-done': 'Forge готов',
    'forge-warning': 'Forge',
    done: 'Готово'
  };

  if (createState.busy) {
    if (data.phase === 'loader') {
      const label = loaderLabel(data.loader || ($('#create-loader') || {}).value || 'fabric');
      createStatus(`Устанавливаю ${label}…`, 'Получаю список версий загрузчика');
    } else if (data.phase === 'loader-done') {
      createStatus('Загрузчик установлен', 'Завершаю создание сборки');
    }
  }

  if (data.phase === 'forge-warning' && data.message) {
    logLine(`[forge] ${data.message}`);
    return;
  }
  if (data.phase === 'mod' && data.name) {
    $('#launch-status').textContent = `Скачивание мода ${data.name}...`;
    return;
  }

  const total = data.total || 0;
  const done = data.done || 0;
  const percent = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  $('#progress-wrap').hidden = false;
  $('#progress-fill').style.width = `${percent}%`;
  $('#progress-text').textContent = `${percent}%`;
  const name = phaseNames[data.phase] || data.phase;
  $('#launch-status').textContent = `${name}: ${done}/${total}`;
});

api.on('game-log', (data) => {
  if (!data || !data.line) return;
  for (const line of String(data.line).split(/\r?\n/)) {
    if (!line.trim()) continue;
    logLine(line, /error|exception|could not/i.test(line) ? 'err' : '');
  }
});

api.on('game-state', (data) => {
  const wrap = $('#progress-wrap');
  if (!data) return;
  if (data.state === 'preparing') {
    wrap.hidden = false;
    $('#launch-status').textContent = 'Подготовка к запуску...';
  }
  if (data.state === 'launching') {
    wrap.hidden = true;
    $('#launch-status').textContent = 'Игра запускается...';
    $('#btn-kill').hidden = false;
  }
  if (data.state === 'running') {
    wrap.hidden = true;
    $('#launch-status').textContent = 'Игра работает';
    $('#btn-kill').hidden = false;
    $('#btn-play').disabled = true;
    $('#btn-play-text').textContent = 'ЗАПУЩЕНО';
  }
  if (data.state === 'stopped') {
    wrap.hidden = true;
    $('#btn-kill').hidden = true;
    $('#btn-play-text').textContent = 'ИГРАТЬ';
    $('#btn-play').disabled = false;
    $('#launch-status').textContent = data.error ? `Игра закрылась: ${data.error}` : 'Игра закрыта';
    updatePlayAvailability();
    loadInstances();
  }
});

/* ---------------- Инициализация ---------------- */

async function init() {
  try {
    const info = await call(api.app.info());
    $('#app-version').textContent = info.version;
    $('#about-version').textContent = info.version;
    $('#about-electron').textContent = info.electron || 'браузер';
    $('#about-node').textContent = info.node || '—';
    $('#about-cpu').textContent = info.cpu || '—';
    $('#root-dir').textContent = info.rootDir;
    $('#stat-memory').textContent = `${info.totalMemoryGb || '—'} ГБ`;
    $('#memory-hint').textContent = `Доступно ОЗУ: ${info.freeMemoryGb} ГБ из ${info.totalMemoryGb} ГБ. Рекомендуется не более 50% для игры.`;
    if (state.settings) {
      const max = parseInt((state.settings.memory || {}).max, 10) || 4;
      if (info.totalMemoryGb && max > info.totalMemoryGb) {
        $('#memory-hint').textContent += ' Текущий лимит больше объёма ОЗУ — уменьшите максимум.';
      }
    }
  } catch (err) {
    console.warn(err);
  }

  await loadSettings();
  await loadAccounts();
  await Promise.all([loadVersions(), loadInstances()]);
  setAuthMode('elyby');
  logLine('[launcher] ProtoPrismMC запущен');
}

init();
