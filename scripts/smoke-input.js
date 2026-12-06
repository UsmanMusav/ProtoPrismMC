'use strict';

/**
 * Проверка ввода в реальном (headless) браузере.
 * Причина появления: при старом CSS невидимая подложка модалки перехватывала
 * клики, и в поля аккаунта нельзя было ничего ввести.
 *
 * Запуск: CHROME_PATH=/путь/к/chrome node scripts/smoke-input.js
 * Если браузер недоступен, скрипт честно сообщает об этом и выходит с кодом 0,
 * чтобы не ломать сборку (в CI браузера нет).
 */
const path = require('path');

const CHROME = process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH || '';
let puppeteer = null;
function loadPuppeteer() {
  const candidates = ['puppeteer-core', 'puppeteer', path.join('/tmp/pp/node_modules', 'puppeteer-core')];
  for (const name of candidates) {
    try {
      return require(name);
    } catch {
      /* пробуем следующий */
    }
  }
  return null;
}

async function main() {
  puppeteer = loadPuppeteer();
  if (!puppeteer || !CHROME) {
    console.log('⚠ Браузер не задан (CHROME_PATH) — проверка ввода пропущена.');
    return 0;
  }
  const base = process.env.BASE_URL || 'http://127.0.0.1:4173/app/';
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'shell',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 820 });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));

  await page.goto(base, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));

  const checks = [];
  const check = (name, ok, extra = '') => {
    checks.push({ name, ok });
    console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
  };

  // Ничего не должно перекрывать интерфейс при запуске
  const overlay = await page.evaluate(() => {
    const at = document.elementFromPoint(640, 410);
    return at ? at.className || at.tagName : 'null';
  });
  check('при запуске нет модалки поверх интерфейса', !String(overlay).includes('modal'), overlay);

  // Аккаунт: реальный набор с клавиатуры
  await page.click('#sidebar-switch');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#login-username');
  await page.keyboard.type('PlayerOne');
  const user = await page.$eval('#login-username', (e) => e.value);
  check('ввод логина с клавиатуры', user === 'PlayerOne', user);

  await page.click('#login-password');
  await page.keyboard.type('secret123');
  const pass = await page.$eval('#login-password', (e) => e.value);
  check('ввод пароля с клавиатуры', pass === 'secret123', `${pass.length} символов`);

  await page.click('#btn-login');
  await new Promise((r) => setTimeout(r, 1200));
  const signed = await page.evaluate(() => ({
    account: document.querySelector('#sidebar-name').textContent,
    count: document.querySelectorAll('#accounts-list .account-item').length
  }));
  check('вход выполняется кликом', signed.count >= 1, `аккаунтов: ${signed.count}`);

  // Создание сборки: имя подставлено, поля работают
  await page.evaluate(() => document.querySelector('[data-page="home"]').click());
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#btn-new-instance');
  await new Promise((r) => setTimeout(r, 400));
  const suggested = await page.$eval('#create-name', (e) => e.value);
  check('имя сборки подставлено автоматически', suggested.length > 0, suggested);
  await page.click('#create-name');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.type('Моя сборка');
  const typed = await page.$eval('#create-name', (e) => e.value);
  check('название сборки вводится', typed === 'Моя сборка', typed);

  check('нет ошибок в консоли', problems.length === 0, problems.slice(0, 2).join(' | '));

  await page.screenshot({ path: path.join(require('os').tmpdir(), 'protoprism-input.png') });
  await browser.close();

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${failed.length ? '❌' : '✅'} Проверок: ${checks.length}, провалено: ${failed.length}`);
  return failed.length ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('Ошибка проверки ввода:', err.message);
    process.exit(1);
  });
