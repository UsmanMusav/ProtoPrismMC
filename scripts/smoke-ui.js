'use strict';

/**
 * Проверка интерфейса: грузит src/index.html в jsdom, подключает демо-бэкенд
 * и выполняет ключевые сценарии. Запуск: node scripts/smoke-ui.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { createMock } = require('../electron/core/mock');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(ROOT, 'src/renderer.js'), 'utf8');

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (err) => errors.push(err.message));
virtualConsole.on('error', (...args) => errors.push(args.join(' ')));

const dom = new JSDOM(html, {
  url: 'http://localhost:4173/',
  runScripts: 'outside-only',
  virtualConsole,
  pretendToBeVisual: true,
  beforeParse(window) {
    window.protoprism = createMock();
    window.confirm = () => true;
    window.prompt = () => 'Ответ';
  }
});

const { window } = dom;
window.eval(renderer);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = (sel) => window.document.querySelector(sel);
const $$ = (sel) => Array.from(window.document.querySelectorAll(sel));

const checks = [];
function check(name, condition, extra = '') {
  checks.push({ name, ok: Boolean(condition), extra });
  console.log(`${condition ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
}

(async () => {
  await sleep(400);

  // Главная
  check('версии загружены в быстрый запуск', $$('#quick-version option').length >= 10, `${$$('#quick-version option').length} опций`);
  check('сборки отрисованы', $$('#instance-grid .instance-card').length === 3, `${$$('#instance-grid .instance-card').length} карточек`);
  check('активная сборка в hero', $('#active-instance-name').textContent.trim().length > 0, $('#active-instance-name').textContent);
  check('чипы версии/загрузчика', $('#active-instance-chips').textContent.includes('модов'));

  // Аккаунты
  check('аккаунт подставлен в сайдбар', $('#sidebar-name').textContent === 'ProtoPrism', $('#sidebar-name').textContent);
  window.document.querySelector('[data-page="account"]').click();
  await sleep(50);
  check('страница аккаунта активна', $('#page-account').classList.contains('active'));
  check('список аккаунтов отрисован', $$('#accounts-list .account-item').length === 1);
  window.document.querySelector('[data-mode="offline"]').click();
  check('офлайн-режим: скрыт пароль', $('#password-row').hidden === true);
  check('офлайн-режим: кнопка переименована', $('#btn-login').textContent.includes('офлайн'), $('#btn-login').textContent);

  // Офлайн-вход
  $('#login-username').value = 'Steve';
  $('#login-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(1200);
  check('офлайн-аккаунт добавлен', $$('#accounts-list .account-item').length === 2, `${$$('#accounts-list .account-item').length} аккаунтов`);

  // Моды
  window.document.querySelector('[data-page="mods"]').click();
  await sleep(300);
  $('#mods-query').value = 'sodium';
  $('#btn-mods-search').click();
  await sleep(800);
  check('поиск модов вернул результаты', $$('#mods-results .mod-card').length > 0, `${$$('#mods-results .mod-card').length} модов`);
  const installBtn = $('[data-install-mod]');
  if (installBtn) {
    installBtn.click();
    await sleep(1200);
    check('мод установлен (карточка обновилась)', installBtn.textContent.includes('Установлено'), installBtn.textContent);
    check('список установленных обновился', $$('#installed-mods .installed-item').length >= 1 && $('#installed-mods').textContent.includes('sodium'), $('#installed-mods').textContent.trim());
  } else {
    check('кнопка установки мода найдена', false);
  }

  // Настройки
  window.document.querySelector('[data-page="settings"]').click();
  await sleep(100);
  check('настройки загружены', $('#set-mem-max').value === '4G', $('#set-mem-max').value);
  $('#set-mem-max').value = '6G';
  $('#btn-save-settings').click();
  await sleep(400);
  check('настройки сохранены', $('#toast').textContent.includes('сохранены'), $('#toast').textContent);

  // Запуск (демо)
  window.document.querySelector('[data-page="home"]').click();
  await sleep(100);
  $('#btn-play').click();
  await sleep(800);
  check('прогресс показывается при запуске', $('#progress-wrap').hidden === false);

  check('нет ошибок в консоли jsdom', errors.length === 0, errors.slice(0, 2).join(' | '));

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${failed.length ? '❌' : '✅'} Проверок: ${checks.length}, провалено: ${failed.length}`);
  if (failed.length) process.exitCode = 1;
})();
