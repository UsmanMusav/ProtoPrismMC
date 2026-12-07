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
  contentInstanceId: null,
  contentKind: 'mod',
  files: [],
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

/**
 * Иконка сборки: готовая картинка (пресет или своя), если она есть,
 * иначе — первая буква названия. Пресеты приходят из бэкенда как data-URL.
 */
function instanceIconHtml(instance, { className = 'instance-icon', letterTarget = '' } = {}) {
  if (!instance) return `<div class="${className}">?</div>`;
  const src = instance.iconData;
  if (src) {
    return `<div class="${className} has-image"><img src="${escapeHtml(src)}" alt="" draggable="false" /></div>`;
  }
  const letter = escapeHtml(String(instance.name || '?').slice(0, 1).toUpperCase());
  const idAttr = letterTarget ? ` id="${letterTarget}"` : '';
  return `<div class="${className}"${idAttr}>${letter}</div>`;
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
  if (name === 'content') {
    if (!state.contentInstanceId) state.contentInstanceId = selectedInstanceId();
    renderContentHeader();
    refreshFiles();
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

/** Суммарное время в игре — как в Prism: «5 ч 20 мин», «1 д 4 ч». */
function formatPlayTime(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  if (total < 1) return 'Ещё не играли';
  if (total < 60) return `${total} мин`;
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  if (days > 0) return `${days} д ${hours} ч`;
  return mins ? `${hours} ч ${mins} мин` : `${hours} ч`;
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
    $('#sidebar-name').textContent = 'Войти в аккаунт';
    $('#sidebar-type').textContent = 'Ely.by или офлайн';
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
  if ($('#auth-server-row')) $('#auth-server-row').hidden = mode !== 'custom';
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
    state.latestVersion = data.latest || (data.versions[0] && data.versions[0].id) || '';
    const options = data.versions.map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.id)}${v.latest ? ' — последняя' : ''}</option>`).join('');
    $('#create-version').innerHTML = options;
    if (state.latestVersion) $('#create-version').value = state.latestVersion;
    if (!state.versions.length) {
      $('#launch-status').textContent = 'Не удалось получить список версий — проверьте интернет';
    }
  } catch (err) {
    toast(`Версии: ${err.message}`, 'error');
    logLine(`[ошибка] ${err.message}`, 'err');
  }
}



/* ---------------- Инстансы ---------------- */

function instanceChips(instance) {
  if (!instance) return '';
  // Версия отдельным чипом не нужна: она есть в свойствах панели.
  const chips = [
    `<span class="chip accent">${escapeHtml(loaderLabel(instance.loader))}${instance.loaderVersion ? ` ${escapeHtml(instance.loaderVersion)}` : ''}</span>`,
    `<span class="chip">${instance.modsCount || 0} модов</span>`,
    `<span class="chip">${escapeHtml(instance.memory ? instance.memory.max : '4G')} ОЗУ</span>`
  ];
  return chips.join('');
}

function renderHero() {
  const instance = state.instances.find((i) => i.id === state.activeInstanceId) || state.instances[0] || null;
  const folderBtn = $('#btn-open-folder');
  const panel = state.instances.length ? 'ready' : 'empty';
  $$('.detail-actions .btn, .detail-links .link').forEach((el) => {
    if (el.id === 'btn-play') return;
    el.disabled = panel === 'empty';
  });

  if (instance) {
    state.activeInstanceId = instance.id;
    $('#active-instance-name').textContent = instance.name;
    $('#active-instance-chips').innerHTML = instanceChips(instance);
    $('#home-subtitle').textContent = `Minecraft ${instance.version} · ${loaderLabel(instance.loader)}`;
    const activeIcon = $('#active-instance-icon');
    activeIcon.innerHTML = instanceIconHtml(instance, { className: 'detail-icon', letterTarget: 'active-instance-letter' });

    $('#active-version').textContent = `Minecraft ${instance.version}`;
    $('#active-loader').textContent = `${loaderLabel(instance.loader)}${instance.loaderVersion ? ` ${instance.loaderVersion}` : ''}`;
    $('#active-content').textContent = instance.modsCount ? `${instance.modsCount} модов` : 'Без модов';
    $('#active-last-played').textContent = instance.lastPlayed ? timeAgo(instance.lastPlayed) : 'Ещё не запускалась';
    $('#active-playtime').textContent = formatPlayTime(instance.playTimeMinutes);

    folderBtn.hidden = false;
    folderBtn.dataset.folder = instance.id;
    ['#btn-active-mods', '#btn-active-edit', '#btn-active-duplicate', '#btn-active-delete'].forEach((sel) => {
      const el = $(sel);
      if (el) el.dataset.instance = instance.id;
    });
  } else {
    $('#active-instance-name').textContent = 'Сборок пока нет';
    $('#active-instance-chips').innerHTML = '';
    const activeIcon = $('#active-instance-icon');
    if (activeIcon) activeIcon.innerHTML = '<div class="detail-icon" id="active-instance-letter">?</div>';
    $('#home-subtitle').textContent = 'Создайте первую сборку';
    ['#active-version', '#active-loader', '#active-content', '#active-last-played', '#active-playtime'].forEach((sel) => {
      const el = $(sel);
      if (el) el.textContent = '—';
    });
    folderBtn.hidden = true;
  }
  updatePlayAvailability();
}

function renderInstances() {
  const grid = $('#instance-grid');

  if (!state.instances.length) {
    grid.innerHTML = `<div class="empty">
      <div class="empty-title">Сборок пока нет</div>
      <div class="muted small">Создайте первую — выберите версию и загрузчик.</div>
      <button class="btn primary" data-new-instance>Создать сборку</button>
    </div>`;
    const emptyCount = $('#instance-count');
    if (emptyCount) emptyCount.textContent = '';
    renderHero();
    return;
  }

  grid.innerHTML = state.instances.map((instance) => `
    <div class="instance-card ${instance.id === state.activeInstanceId ? 'selected' : ''}" data-instance="${escapeHtml(instance.id)}" role="button" tabindex="0">
      ${instanceIconHtml(instance)}
      <div class="instance-info">
        <h3>${escapeHtml(instance.name)}</h3>
        <div class="instance-sub">${escapeHtml(instance.version)} · ${escapeHtml(loaderLabel(instance.loader))}${instance.loaderVersion ? ' ' + escapeHtml(instance.loaderVersion) : ''}</div>
      </div>
      <div class="instance-side">
        <span class="instance-mods">${instance.modsCount || 0} мод.</span>
        <button class="btn primary instance-play" data-play="${escapeHtml(instance.id)}">Играть</button>
      </div>
    </div>
  `).join('');

  const countEl = $('#instance-count');
  if (countEl) countEl.textContent = `${state.instances.length}`;

  wireInstanceButtons();
  renderHero();
}

function selectedInstanceId() {
  if (state.activeInstanceId && state.instances.some((i) => i.id === state.activeInstanceId)) return state.activeInstanceId;
  return state.instances[0] ? state.instances[0].id : null;
}

function wireInstanceButtons() {
  const selectCard = (el) => {
    state.activeInstanceId = el.dataset.instance;
    renderInstances();
  };
  $$('.instance-card').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      selectCard(el);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectCard(el);
      }
    });
  });

  const folderBtn = $('#btn-open-folder');
  if (folderBtn && !folderBtn.dataset.wired) {
    folderBtn.dataset.wired = '1';
    folderBtn.addEventListener('click', async () => {
      const id = folderBtn.dataset.folder || selectedInstanceId();
      if (!id) return;
      try {
        await call(api.instances.openFolder(id));
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  $$('[data-play]').forEach((btn) => btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    state.activeInstanceId = btn.dataset.play;
    renderInstances();
    await play(btn.dataset.play);
  }));

  $$('[data-mods]').forEach((btn) => btn.addEventListener('click', () => {
    state.contentInstanceId = btn.dataset.mods;
    state.contentKind = 'mod';
    showPage('content');
  }));

  $$('[data-folder]').forEach((btn) => btn.addEventListener('click', async () => {
    try {
      await call(api.instances.openFolder(btn.dataset.folder));
    } catch (err) {
      toast(err.message, 'error');
    }
  }));

  $$('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openEditInstance(btn.dataset.edit)));
}

/* Действия панели выбранной сборки: открыть контент, настройки, удалить. */
async function deleteInstance(id) {
  const instance = state.instances.find((i) => i.id === id);
  if (!instance) return;
  if (!window.confirm(`Удалить сборку «${instance.name}»?`)) return;
  const deleteFiles = window.confirm('Удалить также файлы игры (миры, моды)?\nОК — удалить всё, Отмена — оставить папку.');
  try {
    await call(api.instances.remove(instance.id, { deleteFiles }));
    toast('Сборка удалена');
    state.activeInstanceId = null;
    await loadInstances();
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('#btn-active-mods').addEventListener('click', () => {
  const id = $('#btn-active-mods').dataset.instance || selectedInstanceId();
  if (!id) return;
  state.contentInstanceId = id;
  state.contentKind = 'mod';
  showPage('content');
});
$('#btn-active-edit').addEventListener('click', () => {
  const id = $('#btn-active-edit').dataset.instance || selectedInstanceId();
  if (id) openEditInstance(id);
});
$('#btn-active-duplicate').addEventListener('click', async () => {
  const id = $('#btn-active-duplicate').dataset.instance || selectedInstanceId();
  if (!id) return;
  const btn = $('#btn-active-duplicate');
  btn.disabled = true;
  try {
    const copy = await call(api.instances.duplicate(id), 'Не удалось продублировать');
    state.activeInstanceId = copy.id;
    await loadInstances();
    toast('Сборка продублирована', 'success');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});
$('#btn-active-delete').addEventListener('click', () => {
  const id = $('#btn-active-delete').dataset.instance || selectedInstanceId();
  if (id) deleteInstance(id);
});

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

let editingId = null;

/* ---------------- Иконки сборок ---------------- */

/**
 * Набор иконок как в Prism: пресеты + своя картинка + буква. Список берём у
 * бэкенда (в Electron это реальный набор, в демо — тот же), поэтому интерфейс
 * не знает про конкретные картинки.
 */
const iconState = { presets: [], data: {}, loaded: false };

/** Подписи пресетов иконок (набор Prism): в подсказке не должно быть «grass». */
const ICON_TITLES = {
  bee: 'Пчела',
  bee_legacy: 'Пчела (старая)',
  brick: 'Кирпич',
  chicken: 'Курица',
  creeper: 'Крипер',
  diamond: 'Алмаз',
  dirt: 'Земля',
  enderman: 'Эндермен',
  enderpearl: 'Эндер-жемчуг',
  fabricmc: 'Fabric',
  flame: 'Пламя',
  fox: 'Лиса',
  fox_legacy: 'Лиса (старая)',
  ftb_logo: 'FTB',
  gear: 'Шестерёнка',
  gold: 'Золото',
  grass: 'Трава',
  herobrine: 'Херобрин',
  iron: 'Железо',
  magitech: 'Magitech',
  meat: 'Мясо',
  modrinth: 'Modrinth',
  neoforged: 'NeoForge',
  netherstar: 'Звезда Нижнего мира',
  planks: 'Доски',
  prismlauncher: 'Prism',
  quiltmc: 'Quilt',
  skeleton: 'Скелет',
  squarecreeper: 'Крипер 8×8',
  steve: 'Стив',
  stone: 'Камень',
  tnt: 'TNT'
};

/** SVG пресета рисуем в CSS-маске? Нет — отдаём как <img>, проще и без сборки. */
function presetIconUrl(name) {
  return iconState.data[name] || '';
}

async function loadIconPresets() {
  if (iconState.loaded) return;
  try {
    const res = await call(api.instances.icons());
    // Поддерживаем оба вида ответа: список имён (старый) и { presets, data }.
    const presets = Array.isArray(res) ? res : (res && res.presets) || [];
    iconState.presets = presets;
    iconState.data = (res && res.data) || {};
    iconState.loaded = true;
  } catch {
    iconState.presets = [];
  }
}

function renderIconGrid(instance) {
  const grid = $('#icon-grid');
  if (!grid) return;
  const chosen = instance ? instance.icon || 'grass' : 'grass';
  const customData = iconState.customPreview;
  const cells = [];

  // Буква — тоже вариант: иногда картинка не нужна.
  cells.push(`<button class="icon-cell ${chosen === 'letter' ? 'selected' : ''}" data-icon="letter" title="Первая буква названия">
    <span class="icon-letter">${escapeHtml(String((instance && instance.name) || '?').slice(0, 1).toUpperCase())}</span>
  </button>`);

  for (const name of iconState.presets) {
    const src = presetIconUrl(name);
    cells.push(`<button class="icon-cell ${chosen === name ? 'selected' : ''}" data-icon="${escapeHtml(name)}" title="${escapeHtml(ICON_TITLES[name] || name)}">
      ${src ? `<img src="${escapeHtml(src)}" alt="" draggable="false" />` : `<span class="icon-letter">${escapeHtml(name.slice(0, 1).toUpperCase())}</span>`}
    </button>`);
  }

  cells.push(`<button class="icon-cell custom ${chosen === 'custom' ? 'selected' : ''}" id="icon-cell-custom" title="Своя картинка">
    ${customData ? `<img src="${escapeHtml(customData)}" alt="" draggable="false" />` : '<span class="icon-letter">＋</span>'}
  </button>`);

  grid.innerHTML = cells.join('');
  grid.querySelectorAll('[data-icon]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!editingId) return;
      try {
        await call(api.instances.setIcon(editingId, btn.dataset.icon));
        iconState.customPreview = null;
        await loadInstances();
        const updated = state.instances.find((i) => i.id === editingId);
        if (updated) renderIconGrid(updated);
      } catch (err) {
        $('#edit-error').textContent = err.message;
      }
    });
  });
  grid.querySelector('#icon-cell-custom').addEventListener('click', pickCustomIcon);
}

async function openEditInstance(id) {
  const instance = state.instances.find((i) => i.id === id);
  if (!instance) return;
  editingId = id;
  iconState.customPreview = instance.icon === 'custom' ? instance.iconData : null;
  await loadIconPresets();
  $('#edit-name').value = instance.name;
  const max = instance.memory ? String(instance.memory.max) : '4G';
  const select = $('#edit-memory');
  if (!Array.from(select.options).some((o) => o.value === max)) {
    select.insertAdjacentHTML('beforeend', `<option>${escapeHtml(max)}</option>`);
  }
  select.value = max;
  $('#edit-hint').textContent = `${instance.version} · ${loaderLabel(instance.loader)}${instance.loaderVersion ? ' ' + instance.loaderVersion : ''}`;
  $('#btn-edit-reinstall').hidden = !instance.loader || instance.loader === 'vanilla';
  $('#edit-error').textContent = '';
  renderIconGrid(instance);
  $('#modal-edit').hidden = false;
  $('#edit-name').focus();
  $('#edit-name').select();
}

/** Своя картинка: диалог открывает бэкенд (в демо — сразу подставляет пример). */
async function pickCustomIcon() {
  if (!editingId) return;
  try {
    const res = await call(api.instances.pickIcon(editingId));
    if (res && res.canceled) return;
    iconState.customPreview = (res && res.dataUrl) || null;
    await loadInstances();
    const updated = state.instances.find((i) => i.id === editingId);
    if (updated) renderIconGrid(updated);
  } catch (err) {
    $('#edit-error').textContent = err.message;
  }
}

$('#btn-icon-custom').addEventListener('click', pickCustomIcon);

function closeEditModal() {
  editingId = null;
  $('#modal-edit').hidden = true;
}

/**
 * Переустановка загрузчика: помогает, когда профиль версии потерялся или jar
 * скачались битыми («не удаётся найти Fabric Loader»). Флаг обнуляем, чтобы
 * main.js собрал профиль заново.
 */
async function reinstallLoader() {
  if (!editingId) return;
  const instance = state.instances.find((i) => i.id === editingId);
  if (!instance) return;
  if (!instance.loader || instance.loader === 'vanilla') {
    $('#edit-error').textContent = 'В этой сборке нет загрузчика — выберите Fabric или Forge при создании.';
    return;
  }

  const btn = $('#btn-edit-reinstall');
  const label = loaderLabel(instance.loader);
  btn.disabled = true;
  btn.textContent = `Устанавливаю ${label}…`;
  $('#edit-error').textContent = '';

  try {
    await call(api.instances.update(editingId, { loaderInstalled: false }));
    await call(api.instances.installLoader(editingId), `Не удалось установить ${label}`);
    await loadInstances();
    toast(`${label} переустановлен`, 'success');
    closeEditModal();
  } catch (err) {
    $('#edit-error').textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Переустановить загрузчик';
  }
}

$('#btn-edit-reinstall').addEventListener('click', reinstallLoader);
$('#btn-edit-cancel').addEventListener('click', closeEditModal);
$('#modal-edit').addEventListener('click', (e) => {
  if (e.target.id === 'modal-edit') closeEditModal();
});
$('#btn-edit-save').addEventListener('click', async () => {
  if (!editingId) return;
  const name = $('#edit-name').value.trim();
  if (!name) {
    $('#edit-error').textContent = 'Введите название сборки';
    return;
  }
  const instance = state.instances.find((i) => i.id === editingId);
  const memory = { ...((instance && instance.memory) || {}), max: $('#edit-memory').value };
  try {
    await call(api.instances.update(editingId, { name, memory }));
    closeEditModal();
    await loadInstances();
    toast('Сборка обновлена', 'success');
  } catch (err) {
    $('#edit-error').textContent = err.message;
  }
});

/* ---------------- Создание сборки ---------------- */

function suggestedName() {
  const version = $('#create-version').value || state.latestVersion || '';
  const loader = $('#create-loader').value;
  return `${loaderLabel(loader)} ${version}`.trim();
}

async function openCreateModal() {
  $('#create-error').textContent = '';
  if (!state.versions.length) await loadVersions();
  if (state.latestVersion) $('#create-version').value = state.latestVersion;
  $('#create-loader').value = 'vanilla';
  $('#create-loader-version').innerHTML = '<option value="">Последняя стабильная</option>';
  $('#create-name').value = suggestedName();
  nameEdited = false;
  resetCreateUi();
  $('#modal-create').hidden = false;
  $('#create-name').focus();
  $('#create-name').select();
}

function closeCreateModal() {
  $('#modal-create').hidden = true;
}

$('#btn-new-instance').addEventListener('click', openCreateModal);
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-new-instance]')) openCreateModal();
});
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

let nameEdited = false;
$('#create-name').addEventListener('input', () => {
  nameEdited = $('#create-name').value.trim() !== suggestedName().trim();
});
function refreshSuggestedName() {
  if (!nameEdited) $('#create-name').value = suggestedName();
}
$('#create-version').addEventListener('change', () => {
  refreshSuggestedName();
  refreshLoaderVersions();
});
$('#create-loader').addEventListener('change', () => {
  refreshSuggestedName();
  refreshLoaderVersions();
});

let loaderVersionsToken = 0;
async function refreshLoaderVersions() {
  // Токен против гонки: медленный ответ по старой версии не должен
  // перетереть список, открытый для новой.
  const token = ++loaderVersionsToken;
  const mcVersion = $('#create-version').value;
  const loader = $('#create-loader').value;
  const select = $('#create-loader-version');
  select.innerHTML = '<option value="">Автоматически</option>';
  if (!mcVersion || loader === 'vanilla') return;
  try {
    const all = await call(api.versions.loaders(mcVersion));
    if (token !== loaderVersionsToken) return;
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
    if (token !== loaderVersionsToken) return;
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
  $('#btn-create-ok').textContent = 'Создать';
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

/* ---------------- Запуск игры ---------------- */

function updatePlayAvailability() {
  const playBtn = $('#btn-play');
  const hasInstance = Boolean(selectedInstanceId());
  playBtn.disabled = !hasInstance || state.loading;
  // Пока открыта карточка падения, статус объясняет причину — не затираем её
  // на «Готово к запуску» при каждой перерисовке списка сборок.
  const crashCard = $('#crash-card');
  if (crashCard && !crashCard.hidden) return;
  const launchStatus = $('#launch-status');
  if (!hasInstance) {
    launchStatus.textContent = 'Сначала создайте сборку';
  } else if (!state.loading && !state.launched) {
    launchStatus.textContent = 'Готово к запуску';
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
  hideCrash();
  logLine(`[launcher] Запуск сборки ${id}`);

  try {
    const result = await call(api.launcher.play({ instanceId: id }));
    logLine(`[launcher] Игра запущена, pid ${result.pid}`, 'ok');
    $('#launch-status').textContent = `Игра запущена (pid ${result.pid})`;
    $('#btn-kill').hidden = false;
  } catch (err) {
    // Прогресс-бар иначе остаётся висеть на последнем проценте после ошибки.
    $('#progress-wrap').hidden = true;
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

/* ---------------- Диагностика падений ---------------- */

let lastCrash = null;

/**
 * Показывает причину падения по-человечески. Пустое место тут хуже всего:
 * раньше игра просто «закрывалась», и было непонятно, что делать.
 */
function showCrash(diagnosis) {
  const card = $('#crash-card');
  if (!card) return;
  if (!diagnosis || (!diagnosis.crashed && diagnosis.level !== 'warning' && diagnosis.level !== 'blocked')) {
    card.hidden = true;
    return;
  }
  const first = diagnosis.causes && diagnosis.causes[0];
  lastCrash = diagnosis;
  $('#crash-title').textContent = first ? first.title : 'Игра упала';
  $('#crash-reason').textContent = first ? first.reason : 'Причина не распознана.';
  $('#crash-fix').textContent = first ? first.fix : '';

  // Остальные найденные причины — компактным списком, без простыни текста.
  const extra = $('#crash-extra');
  const others = (diagnosis.causes || []).slice(1);
  if (others.length) {
    // Свёрнуто: главная причина и что делать видны сразу, остальное — по клику,
    // иначе карточка занимает весь экран и закрывает кнопки сборки.
    extra.hidden = false;
    extra.innerHTML = `<details class="crash-more">
      <summary>Ещё возможные причины (${others.length})</summary>
      ${others.map((cause) => `<div class="crash-item"><strong>${escapeHtml(cause.title)}</strong>${escapeHtml(cause.reason)}</div>`).join('')}
    </details>`;
  } else {
    extra.hidden = true;
    extra.innerHTML = '';
  }

  // Выдержка из свежего отчёта: если правила не совпали, чаще всего причина
  // видна именно здесь — показываем сразу, не заставляя открывать файл.
  const excerptWrap = $('#crash-excerpt-wrap');
  const excerpt = String(diagnosis.excerpt || '').trim();
  if (excerptWrap) {
    excerptWrap.hidden = !excerpt;
    if (excerpt) {
      $('#crash-excerpt').textContent = excerpt;
      excerptWrap.open = true;
    }
  }

  $('#btn-crash-report').hidden = !diagnosis.reportPath;
  card.hidden = false;
  card.dataset.level = diagnosis.level || 'crash';
  // Панель может быть прокручена вверх — показываем причину целиком.
  if (card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
}

function hideCrash() {
  lastCrash = null;
  const card = $('#crash-card');
  if (card) card.hidden = true;
}

$('#btn-crash-close').addEventListener('click', hideCrash);
$('#btn-crash-retry').addEventListener('click', () => play());
$('#btn-crash-report').addEventListener('click', async () => {
  try {
    await call(api.app.openLog('report'));
  } catch (err) {
    toast(err.message, 'error');
  }
});
$('#btn-crash-log').addEventListener('click', async () => {
  try {
    await call(api.app.openLog('log'));
  } catch (err) {
    toast(err.message, 'error');
  }
});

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

/* ---------------- Сборка: моды, ресурспаки, шейдеры ---------------- */

/** Виды контента: подписи и подсказки для каждого раздела. */
const CONTENT = {
  mod: {
    title: 'Моды',
    noun: 'мод',
    folder: 'mods',
    queryHint: 'sodium, jei, create',
    empty: 'Модов пока нет. Нажмите «Найти в Modrinth» или добавьте .jar вручную.',
    vanilla: 'В ванильной сборке моды не загрузятся — выберите Fabric/Forge или создайте новую сборку.'
  },
  resourcepack: {
    title: 'Ресурспаки',
    noun: 'ресурспак',
    folder: 'resourcepacks',
    queryHint: 'faithful, fresh animations, bare bones',
    empty: 'Ресурспаков пока нет. Нажмите «Найти в Modrinth» или добавьте .zip вручную.',
    vanilla: ''
  },
  shader: {
    title: 'Шейдеры',
    noun: 'шейдер',
    folder: 'shaderpacks',
    queryHint: 'complementary, bsl, solas',
    empty: 'Шейдеров пока нет. Нажмите «Найти в Modrinth» или добавьте .zip вручную.',
    vanilla: 'Шейдеры работают в любой сборке, но для них нужен мод Iris (Fabric) или OptiFine (Forge).'
  }
};

function currentContentInstance() {
  return state.instances.find((i) => i.id === state.contentInstanceId) || state.instances[0] || null;
}

function currentKind() {
  return CONTENT[state.contentKind] ? state.contentKind : 'mod';
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
  if (n >= 1024) return `${Math.round(n / 1024)} КБ`;
  return `${n} Б`;
}

/** Подпись «1.21.5 · Fabric» под заголовком раздела. */
function renderContentHeader() {
  const instance = currentContentInstance();
  const kind = currentKind();
  const info = CONTENT[kind];
  $('#content-title').textContent = info.title;
  $('#content-instance-sub').textContent = instance
    ? `${instance.name} · Minecraft ${instance.version} · ${loaderLabel(instance.loader)}`
    : 'Сначала создайте сборку на странице «Играть»';

  const hint = $('#mods-hint');
  const text = instance && info.vanilla ? info.vanilla : '';
  hint.textContent = text;
  hint.hidden = !text;

  $$('.instance-nav-item[data-kind]').forEach((btn) => btn.classList.toggle('active', btn.dataset.kind === kind));
  $('#content-query').placeholder = `Например: ${info.queryHint}`;

  const select = $('#content-instance');
  select.innerHTML = state.instances
    .map((i) => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)}</option>`)
    .join('');
  if (instance) select.value = instance.id;

  const disabled = !instance;
  ['#btn-content-find', '#btn-content-add-file', '#btn-content-folder', '#btn-content-edit'].forEach((sel) => {
    const el = $(sel);
    if (el) el.disabled = disabled;
  });
}

/** Перечитать файлы выбранного раздела и обновить счётчики. */
async function refreshFiles() {
  const instance = currentContentInstance();
  const kind = currentKind();
  const rows = $('#installed-list');
  const empty = $('#files-empty');

  if (!instance) {
    rows.innerHTML = '';
    empty.hidden = false;
    empty.textContent = 'Сборок нет — создайте первую на странице «Играть».';
    return;
  }

  try {
    const [files, mods, packs, shaders] = await Promise.all([
      call(api.mods.installed(instance.id, kind)),
      call(api.mods.installed(instance.id, 'mod')),
      call(api.mods.installed(instance.id, 'resourcepack')),
      call(api.mods.installed(instance.id, 'shader'))
    ]);
    state.files = files;
    $('#count-mod').textContent = String(mods.length);
    $('#count-resourcepack').textContent = String(packs.length);
    $('#count-shader').textContent = String(shaders.length);

    if (!files.length) {
      rows.innerHTML = '';
      empty.hidden = false;
      empty.textContent = CONTENT[kind].empty;
      return;
    }
    empty.hidden = true;

    rows.innerHTML = files.map((file) => `
      <div class="file-row ${file.enabled ? '' : 'off'}">
        <label class="col-on check" title="${file.enabled ? 'Отключить' : 'Включить'}">
          <input type="checkbox" data-toggle-file="${escapeHtml(file.name)}" ${file.enabled ? 'checked' : ''} />
          <span></span>
        </label>
        <div class="col-name">
          <div class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
        </div>
        <div class="col-size">${formatSize(file.size)}</div>
        <div class="col-actions">
          <button class="icon-btn" data-remove-file="${escapeHtml(file.name)}" title="Удалить">✕</button>
        </div>
      </div>
    `).join('');

    $$('[data-toggle-file]').forEach((input) => input.addEventListener('change', async () => {
      try {
        await call(api.mods.toggle({ instanceId: instance.id, name: input.dataset.toggleFile, type: kind }));
        await refreshFiles();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
    $$('[data-remove-file]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await call(api.mods.remove({ instanceId: instance.id, name: btn.dataset.removeFile, type: kind }));
        await refreshFiles();
        await loadInstances();
        toast(`${CONTENT[kind].noun[0].toUpperCase()}${CONTENT[kind].noun.slice(1)} удалён`);
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
  } catch (err) {
    rows.innerHTML = `<div class="file-error">${escapeHtml(err.message)}</div>`;
    empty.hidden = true;
  }
}

function showBrowse(show) {
  $('#browse').hidden = !show;
  if (show) $('#content-query').focus();
}

let searchToken = 0;
async function searchContent(query) {
  const instance = currentContentInstance();
  const kind = currentKind();
  const q = (query !== undefined ? query : $('#content-query').value).trim();
  const source = $('#content-source').value;
  const container = $('#browse-results');

  if (!q) {
    toast('Введите название');
    return;
  }

  // Токен против гонки: результат медленного старого запроса не должен
  // перетереть свежий (пользователь успел ввести ещё одно слово).
  const token = ++searchToken;
  container.innerHTML = '<div class="empty">Ищу в Modrinth…</div>';
  try {
    const params = {
      query: q,
      type: kind,
      version: instance ? instance.version : undefined,
      loader: instance && instance.loader !== 'vanilla' ? instance.loader : undefined
    };
    const data = source === 'curseforge'
      ? await call(api.mods.searchCurseForge(params))
      : await call(api.mods.search(params));
    if (token !== searchToken) return;

    if (data.requiresKey) {
      container.innerHTML = `<div class="empty">${escapeHtml(data.message)}</div>`;
      return;
    }
    if (!data.mods.length) {
      container.innerHTML = `<div class="empty">Ничего не нашлось для Minecraft ${escapeHtml(instance ? instance.version : '')}. Попробуйте другой запрос.</div>`;
      return;
    }

    container.innerHTML = data.mods.map((item) => `
      <div class="result-row">
        <img class="result-icon" src="${escapeHtml(item.icon || '')}" alt="" loading="lazy" />
        <div class="result-info">
          <div class="result-title">
            ${escapeHtml(item.name)}
            ${item.downloads ? `<span class="tag">${formatNumber(item.downloads)} загрузок</span>` : ''}
          </div>
          <div class="result-desc">${escapeHtml(item.description || '')}</div>
          <div class="result-tags">
            ${(item.loaders || []).filter((l) => CONTENT[kind] && ['fabric', 'forge', 'neoforge', 'quilt'].includes(l)).slice(0, 3)
              .map((l) => `<span class="tag">${escapeHtml(l)}</span>`).join('')}
            ${(item.gameVersions || []).slice(-2).map((v) => `<span class="tag">${escapeHtml(v)}</span>`).join('')}
          </div>
        </div>
        <div class="result-actions">
          <button class="btn primary" data-install="${escapeHtml(item.id)}" data-source="${escapeHtml(item.source)}">Установить</button>
        </div>
      </div>
    `).join('');

    $$('.result-icon').forEach((img) => {
      if (!img.getAttribute('src')) img.style.visibility = 'hidden';
      img.addEventListener('error', () => (img.style.visibility = 'hidden'));
    });

    $$('[data-install]').forEach((btn) => btn.addEventListener('click', async () => {
      const target = currentContentInstance();
      if (!target) return;
      btn.disabled = true;
      btn.textContent = 'Установка…';
      try {
        const result = await call(api.mods.install({
          instanceId: target.id,
          projectId: btn.dataset.install,
          source: btn.dataset.source,
          type: kind
        }));
        btn.textContent = 'Установлено';
        btn.classList.remove('primary');
        toast(`Установлено: ${(result.files || []).join(', ')}`, 'success');
        if (result.missingDependencies && result.missingDependencies.length) {
          toast(`Не хватает зависимостей: ${result.missingDependencies.join(', ')}`, 'error');
        }
        await refreshFiles();
        await loadInstances();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Установить';
        toast(err.message, 'error');
      }
    }));
  } catch (err) {
    if (token !== searchToken) return;
    container.innerHTML = `<div class="empty">Ошибка: ${escapeHtml(err.message)}</div>`;
  }
}

function formatNumber(value) {
  const n = Number(value) || 0;
  if (n > 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n > 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

/* Переключение разделов внутри сборки */
$$('.instance-nav-item[data-kind]').forEach((btn) => btn.addEventListener('click', async () => {
  state.contentKind = btn.dataset.kind;
  renderContentHeader();
  await refreshFiles();
}));

$('#content-instance').addEventListener('change', async (e) => {
  state.contentInstanceId = e.target.value;
  renderContentHeader();
  await refreshFiles();
});

$('#btn-content-find').addEventListener('click', () => showBrowse($('#browse').hidden));
$('#btn-browse-close').addEventListener('click', () => showBrowse(false));
$('#btn-browse-search').addEventListener('click', () => searchContent());
$('#content-query').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') searchContent();
});

$('#btn-content-folder').addEventListener('click', async () => {
  const instance = currentContentInstance();
  if (!instance) return;
  try {
    await call(api.instances.openFolder(instance.id));
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#btn-content-edit').addEventListener('click', () => {
  const instance = currentContentInstance();
  if (instance) openEditInstance(instance.id);
});

/* Добавление файла с диска: копируем в папку раздела выбранной сборки */
$('#btn-content-add-file').addEventListener('click', () => $('#file-picker').click());
$('#file-picker').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  const instance = currentContentInstance();
  if (!instance || !files.length) return;
  if (!api.mods.addFile) {
    toast('Добавление файлов доступно только в приложении', 'error');
    return;
  }
  for (const file of files) {
    try {
      await call(api.mods.addFile({ instanceId: instance.id, type: currentKind(), name: file.name, data: await file.arrayBuffer() }));
      toast(`Добавлено: ${file.name}`, 'success');
    } catch (err) {
      toast(`${file.name}: ${err.message}`, 'error');
    }
  }
  await refreshFiles();
  await loadInstances();
});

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
    $('#set-close-on-play').checked = Boolean(s.closeLauncherOnPlay);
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
    closeLauncherOnPlay: $('#set-close-on-play').checked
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

// «Авто»: чистим путь — лаунчер снова сам подбирает и скачивает Java.
$('#btn-java-auto').addEventListener('click', () => {
  $('#set-java-path').value = '';
  $('#set-java-path').focus();
  toast('Java будет выбрана автоматически', 'success');
});

// Ссылка на получение CurseForge-ключа: в Electron внешние ссылки открываются
// через мост, а не новым окном браузера.
$('#link-curseforge').addEventListener('click', async (e) => {
  e.preventDefault();
  try {
    await call(api.instances.openExternal('https://console.curseforge.com'));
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

/** Заголовок падения: верхний или из первой причины (диagnosis может быть частичным). */
function crashTitle(diagnosis) {
  if (!diagnosis) return 'Игра упала';
  return diagnosis.title
    || (diagnosis.causes && diagnosis.causes[0] && diagnosis.causes[0].title)
    || 'Игра упала';
}

api.on('game-crash', (data) => {
  if (!data) return;
  logLine(`[краш] ${crashTitle(data)}`, 'err');
  showCrash(data);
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
    if (data.diagnosis && data.diagnosis.crashed) {
      showCrash(data.diagnosis);
      // Статус ставим после updatePlayAvailability: он перезаписывает строку
      // на «Готово к запуску», и причина падения терялась.
      updatePlayAvailability();
      $('#launch-status').textContent = `Игра упала: ${crashTitle(data.diagnosis)}`;
    } else {
      updatePlayAvailability();
      $('#launch-status').textContent = data.error ? `Игра закрылась: ${data.error}` : 'Игра закрыта';
    }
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
    $('#memory-hint').textContent = `На компьютере ${info.totalMemoryGb || '—'} ГБ ОЗУ — советуем не больше половины отдавать игре.`;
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
