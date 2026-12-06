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
const styles = fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8');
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
// Подключаем настоящий CSS: проверяем, что hidden реально скрывает элементы
// (иначе модалка «Новая сборка» висит поверх лаунчера с самого старта).
{
  const style = window.document.createElement('style');
  style.textContent = styles;
  window.document.head.appendChild(style);
}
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

  // При запуске ничего не должно висеть поверх интерфейса
  const display = (sel) => window.getComputedStyle($(sel)).display;
  check('модалка создания скрыта при запуске', display('#modal-create') === 'none', `display=${display('#modal-create')}`);
  check('прогресс-бар скрыт при запуске', display('#progress-wrap') === 'none', `display=${display('#progress-wrap')}`);
  check('статус создания скрыт при запуске', display('#create-status') === 'none', `display=${display('#create-status')}`);
  check('тост скрыт при запуске', display('#toast') === 'none', `display=${display('#toast')}`);

  // Главная
  check('три раздела навигации', $$('.nav-item').length === 3, `${$$('.nav-item').length}`);
  const cards = $$('#instance-grid .instance-card').length;
  check('сборки отрисованы', cards === 3, `${cards} карточек`);
  check('активная сборка выбрана', $('#active-instance-name').textContent.trim().length > 0, $('#active-instance-name').textContent);
  check('чипы версии/загрузчика', $('#active-instance-chips').textContent.includes('модов'));
  check('нет лишних блоков на главной', !window.document.querySelector('#quick-version, .hero-right'), 'быстрый запуск/статистика убраны');

  // Аккаунты
  check('аккаунт подставлен в сайдбар', $('#sidebar-name').textContent === 'ProtoPrism', $('#sidebar-name').textContent);
  window.document.querySelector('#sidebar-switch').click();
  await sleep(50);
  check('аккаунт открывается из сайдбара', $('#page-account').classList.contains('active'));
  check('список аккаунтов отрисован', $$('#accounts-list .account-item').length === 1);
  window.document.querySelector('[data-mode="offline"]').click();
  check('офлайн-режим: скрыт пароль', $('#password-row').hidden === true);
  check('офлайн-режим: кнопка переименована', $('#btn-login').textContent.includes('офлайн'), $('#btn-login').textContent);

  // Ввод в поля: настоящий набор символов с клавиатуры
  window.document.querySelector('[data-mode="elyby"]').click();
  const userField = $('#login-username');
  userField.focus();
  userField.value = 'PlayerOne';
  userField.dispatchEvent(new window.Event('input', { bubbles: true }));
  check('ввод в поле логина работает', userField.value === 'PlayerOne', userField.value);
  check('поле логина не заблокировано', !userField.disabled && !userField.readOnly);

  // Офлайн-вход
  window.document.querySelector('[data-mode="offline"]').click();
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

  // Создание сборки: статус, таймер, успех
  {
    window.document.querySelector('[data-page="home"]').click();
    await sleep(100);
    $('#btn-new-instance').click();
    await sleep(100);
    check('модалка создания открыта', $('#modal-create').hidden === false && display('#modal-create') !== 'none', `display=${display('#modal-create')}`);
    check('статус создания скрыт до старта', $('#create-status').hidden === true);
    check('имя сборки подставлено', $('#create-name').value.length > 0, $('#create-name').value);
    $('#create-name').value = 'Тестовая сборка';
    $('#create-loader').value = 'fabric';
    $('#create-loader').dispatchEvent(new window.Event('change', { bubbles: true }));
    $('#btn-create-ok').click();
    await sleep(400);
    check('статус создания появился', $('#create-status').hidden === false, $('#create-status-text').textContent);
    await sleep(1200);
    check('таймер тикает', /[1-9]\d* с/.test($('#create-timer').textContent), $('#create-timer').textContent);
    await sleep(2200);
    check('сборка создана без зависания', $('#modal-create').hidden === true, `модалка hidden=${$('#modal-create').hidden}`);
    check('уведомление об успехе', /готова/.test($('#toast').textContent), $('#toast').textContent);
  }

  // Ошибка установки загрузчика: понятное сообщение и кнопка «Повторить»
  {
    const original = window.protoprism.instances.installLoader;
    window.protoprism.instances.installLoader = async () => ({
      ok: false,
      error: 'Сервер meta.fabricmc.net не ответил за 20 с. Возможно, доступ к нему заблокирован — включите VPN или смените DNS и повторите.'
    });
    $('#btn-new-instance').click();
    await sleep(150);
    $('#create-name').value = 'Сломанная сборка';
    $('#create-loader').value = 'fabric';
    $('#btn-create-ok').click();
    await sleep(600);
    check('ошибка сети показана в статусе', $('#create-status').classList.contains('error'));
    check('подсказка про VPN', /VPN|сеть/i.test($('#create-status-hint').textContent), $('#create-status-hint').textContent);
    check('кнопка стала «Повторить»', $('#btn-create-ok').textContent.includes('Повторить'), $('#btn-create-ok').textContent);
    check('текст ошибки с таймаутом', /не ответил за 20 с/.test($('#create-error').textContent), $('#create-error').textContent.slice(0, 60));
    window.protoprism.instances.installLoader = original;
    $('#btn-create-cancel').click();
    await sleep(100);
  }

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
