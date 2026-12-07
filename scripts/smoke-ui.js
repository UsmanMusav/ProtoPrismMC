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

  // Главный экран как в Prism/Pinecone: список сборок + панель выбранной.
  check('две колонки на главной', Boolean($('.home-layout')), 'список + панель');
  check('панель выбранной сборки', $('.detail-panel') === $('#active-panel'));
  check('в панели показана версия', $('#active-version').textContent.includes('Minecraft'), $('#active-version').textContent);
  check('в панели показан загрузчик', $('#active-loader').textContent.length > 0, $('#active-loader').textContent);
  check('в панели есть действия', ['#btn-active-mods', '#btn-active-edit', '#btn-active-delete', '#btn-active-duplicate'].every((sel) => $(sel)));
  check('игровое время у сборки без запусков', $('#active-playtime').textContent === 'Ещё не играли', $('#active-playtime').textContent);
  check('карточка без кнопок «Моды/Изменить»', $$('.instance-card [data-mods], .instance-card [data-edit]').length === 0);
  check('у карточки есть «Играть»', $$('.instance-card [data-play]').length === 3);

  // Выбор другой сборки обновляет панель.
  const second = window.document.querySelectorAll('.instance-card')[1];
  second.click();
  await sleep(80);
  check('выбор карточки обновляет панель', $('#active-instance-name').textContent.includes('Create'), $('#active-instance-name').textContent);
  check('подсвечена одна карточка', $$('.instance-card.selected').length === 1);
  check('игровое время пересчитано для выбранной сборки', $('#active-playtime').textContent === '5 ч 20 мин', $('#active-playtime').textContent);

  // «Моды и ресурспаки» из панели открывает нужный раздел.
  $('#btn-active-mods').click();
  await sleep(80);
  check('панель открывает раздел сборки', $('#page-content').classList.contains('active'));
  window.document.querySelector('[data-page="home"]').click();
  await sleep(60);

  // Иконки сборок (как в Prism): пресеты, своя картинка, буква.
  check('в списке видны иконки-картинки', $$('.instance-card .instance-icon img').length === 3, `${$$('.instance-card .instance-icon img').length}`);
  check('иконка есть и в панели сборки', Boolean($('#active-instance-icon .detail-icon img')));
  $('#btn-active-edit').click();
  await sleep(300);
  check('в настройках есть сетка иконок', $$('#icon-grid .icon-cell').length >= 9, `${$$('#icon-grid .icon-cell').length}`);
  check('текущая иконка отмечена', $$('#icon-grid .icon-cell.selected').length === 1);
  check('есть вариант «своя картинка»', Boolean($('#icon-cell-custom')));

  const beforeIcon = $('.instance-card.selected .instance-icon img').getAttribute('src');
  $('#icon-grid .icon-cell[data-icon="diamond"]').click();
  await sleep(200);
  const afterIcon = $('.instance-card.selected .instance-icon img').getAttribute('src');
  check('выбор иконки меняет картинку в списке', beforeIcon !== afterIcon);
  check('выбранная иконка одна', $$('#icon-grid .icon-cell.selected').length === 1);

  $('#btn-icon-custom').click();
  await sleep(200);
  check('своя картинка применяется', Boolean($('#icon-cell-custom.selected')));
  window.document.querySelector('#btn-edit-cancel').click();
  await sleep(100);

  // Дублирование сборки (функция Prism): копия появляется в списке.
  const cardsBefore = $$('#instance-grid .instance-card').length;
  $('#btn-active-duplicate').click();
  await sleep(250);
  check('дублирование добавляет сборку', $$('#instance-grid .instance-card').length === cardsBefore + 1, `${cardsBefore} → ${$$('#instance-grid .instance-card').length}`);
  check('копия подписана в списке', $('#instance-grid').textContent.includes('(копия)'));
  check('панель переключилась на копию', $('#active-instance-name').textContent.includes('(копия)'), $('#active-instance-name').textContent);
  check('у копии своё игровое время', $('#active-playtime').textContent === 'Ещё не играли', $('#active-playtime').textContent);

  // Диагностика падения: карточка скрыта, пока игра не упала.
  check('карточка краша скрыта при запуске', $('#crash-card').hidden);
  window.protoprism.emitCrash({
    crashed: true,
    level: 'crash',
    excerpt: 'Exception in thread "main" java.lang.BootstrapMethodError: пакет не найден',
    causes: [{ code: 'mixin', title: 'Конфликт модов (миксины)', reason: 'Моды мешают друг другу.', fix: 'Отключайте моды по половине.' }]
  });
  await sleep(150);
  check('карточка краша показывает причину', !$('#crash-card').hidden && $('#crash-title').textContent.includes('Конфликт'));
  check('в карточке есть что делать', $('#crash-fix').textContent.length > 0);
  check('видна выдержка из отчёта краша', !$('#crash-excerpt-wrap').hidden && $('#crash-excerpt').textContent.includes('BootstrapMethodError'));
  $('#btn-crash-close').click();
  await sleep(100);
  check('карточку краша можно закрыть', $('#crash-card').hidden);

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

  // Сборка: моды / ресурспаки / шейдеры
  window.document.querySelector('[data-page="content"]').click();
  await sleep(400);
  check('страница сборки открыта', $('#page-content').classList.contains('active'));
  check('разделы модов/ресурспаков/шейдеров', $$('.instance-nav-item[data-kind]').length === 3, `${$$('.instance-nav-item[data-kind]').length}`);
  check('таблица файлов отрисована', $('.file-table').textContent.includes('Название'));

  $('#btn-content-find').click();
  await sleep(150);
  check('поиск открывается', $('#browse').hidden === false);
  $('#content-query').value = 'sodium';
  $('#btn-browse-search').click();
  await sleep(800);
  check('поиск вернул результаты', $$('#browse-results .result-row').length > 0, `${$$('#browse-results .result-row').length} результатов`);
  const installBtn = $('[data-install]');
  if (installBtn) {
    installBtn.click();
    await sleep(1200);
    check('мод установлен', installBtn.textContent.includes('Установлено'), installBtn.textContent);
    check('файл появился в таблице', $$('#installed-list .file-row').length >= 1, `${$$('#installed-list .file-row').length} строк`);
  } else {
    check('кнопка установки найдена', false);
  }
  $('#btn-browse-close').click();

  // Ресурспаки: переключение раздела и пустое состояние
  window.document.querySelector('[data-kind="resourcepack"]').click();
  await sleep(400);
  check('раздел ресурспаков активен', $('#content-title').textContent === 'Ресурспаки', $('#content-title').textContent);
  check('у ресурспаков свой список', $('#installed-list').textContent.trim().length === 0 || $('#files-empty').hidden === false);

  // Шейдеры
  window.document.querySelector('[data-kind="shader"]').click();
  await sleep(400);
  check('раздел шейдеров активен', $('#content-title').textContent === 'Шейдеры', $('#content-title').textContent);

  // Настройки
  window.document.querySelector('[data-page="settings"]').click();
  await sleep(100);
  check('настройки разбиты на понятные блоки', $$('#page-settings .settings-card').length === 4 && $$('#page-settings .settings-group').length === 4);
  check('переключатель «закрывать после запуска»', Boolean($('#set-close-on-play')));
  check('у Java есть кнопка «Авто»', Boolean($('#btn-java-auto')));
  check('ссылка на CurseForge-ключ', Boolean($('#link-curseforge')));
  check('настройки загружены', $('#set-mem-max').value === '4G', $('#set-mem-max').value);
  $('#set-mem-max').value = '6G';
  $('#set-close-on-play').checked = true;
  $('#btn-save-settings').click();
  await sleep(400);
  check('настройки сохранены', $('#toast').textContent.includes('сохранены'), $('#toast').textContent);
  check('сохранено закрытие лаунчера после запуска', (await window.protoprism.settings.get()).data.closeLauncherOnPlay === true);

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
