'use strict';

/**
 * Проверка сайта: загрузка index.html в jsdom с замоканным GitHub API,
 * проверка определения ОС, ссылок на релиз и каскада запасных вариантов.
 * Запуск: node scripts/smoke-site.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'site/index.html'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'site/site.js'), 'utf8');

const RELEASE = {
  tag_name: 'v2.0.0',
  name: 'MatronixLauncher v2.0.0',
  published_at: '2026-12-01T10:00:00Z',
  assets: [
    { name: 'MatronixLauncher-Setup.exe', size: 90000000, browser_download_url: 'https://github.com/dl/setup.exe' },
    { name: 'MatronixLauncher-2.0.0-linux-x86_64.AppImage', size: 95400000, browser_download_url: 'https://github.com/dl/app.AppImage' },
    { name: 'MatronixLauncher-2.0.0-linux-portable.tar.gz', size: 80000000, browser_download_url: 'https://github.com/dl/portable.tar.gz' },
    { name: 'MatronixLauncher-2.0.0-mac-arm64.dmg', size: 91000000, browser_download_url: 'https://github.com/dl/mac.dmg' }
  ]
};

function run({ userAgent, platform, fetchImpl }) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (err) => errors.push(err.message));

  const dom = new JSDOM(html, {
    url: 'https://matronix.example/',
    runScripts: 'outside-only',
    virtualConsole,
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = fetchImpl || (async () => ({ ok: true, json: async () => RELEASE }));
      Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
      Object.defineProperty(window.navigator, 'platform', { value: platform, configurable: true });
    }
  });
  const { window } = dom;
  window.eval(script);
  return { window, errors };
}

const wait = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

const checks = [];
function check(name, ok, extra = '') {
  checks.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
}

(async () => {
  // 1. Linux
  {
    const { window, errors } = run({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64' });
    await wait();
    const $ = (s) => window.document.querySelector(s);
    check('Linux: кнопка подписана', /Linux/.test($('#main-download-label').textContent), $('#main-download-label').textContent);
    check('Linux: AppImage в приоритете', $('[data-dl="linux-appimage"]').href.endsWith('app.AppImage'));
    check('Linux: карточка помечена', $('.dl-card.recommended').dataset.os === 'linux');
    check('Linux: версия релиза видна', /v2\.0\.0/.test($('#version-label').textContent), $('#version-label').textContent);
    check('Linux: hero-ссылка = AppImage', $('#main-download').href.endsWith('app.AppImage'));
    check('Linux: нет ошибок jsdom', errors.length === 0, errors.join(' | '));
  }

  // 2. Windows
  {
    const { window } = run({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32' });
    await wait();
    const $ = (s) => window.document.querySelector(s);
    check('Windows: установщик .exe', $('#main-download').href.endsWith('setup.exe'));
    check('Windows: подпись кнопки', /Windows/.test($('#main-download-label').textContent), $('#main-download-label').textContent);
    check('Windows: рекомендация на карточке', $('.dl-card.recommended').dataset.os === 'windows');
  }

  // 3. macOS
  {
    const { window } = run({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel' });
    await wait();
    const $ = (s) => window.document.querySelector(s);
    check('macOS: dmg', $('[data-dl="macos"]').href.endsWith('mac.dmg'));
    check('macOS: рекомендация', $('.dl-card.recommended').dataset.os === 'macos');
  }

  // 4. Ошибка API — ссылки ведут на список релизов
  {
    const { window } = run({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      platform: 'Linux x86_64',
      fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) })
    });
    await wait();
    const $ = (s) => window.document.querySelector(s);
    check('ошибка API: ссылка на все релизы', $('[data-dl="windows"]').href.includes('/releases'), $('[data-dl="windows"]').href);
    check('ошибка API: пометка в статусе', /Не удалось/.test($('#release-info').textContent), $('#release-info').textContent);
    check('ошибка API: пилюля помечена', $('#version-pill').classList.contains('stale'));
  }

  // 5. Нет сети (fetch бросает)
  {
    const { window } = run({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      platform: 'Linux x86_64',
      fetchImpl: async () => { throw new Error('offline'); }
    });
    await wait();
    const $ = (s) => window.document.querySelector(s);
    check('нет сети: страница работает', $('#release-info').textContent.length > 0);
  }

  // 6. Содержимое страницы
  {
    const { window } = run({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64' });
    await wait();
    const doc = window.document;
    check('есть 3 карточки загрузки', doc.querySelectorAll('.dl-card').length === 3);
    check('есть демо-iframe', doc.querySelector('iframe[title*="Демо"]') !== null);
    check('есть 7 вопросов', doc.querySelectorAll('details.faq').length === 7);
    check('есть инструкция из исходников', /npm run dist:win/.test(doc.body.textContent));
    check('CSP без inline-скриптов', doc.querySelectorAll('script:not([src])').length === 0);
    const external = [...doc.querySelectorAll('a[target="_blank"]')].every((a) => /^https:\/\//.test(a.href));
    check('внешние ссылки только https', external);
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${failed.length ? '❌' : '✅'} Проверок: ${checks.length}, провалено: ${failed.length}`);
  if (failed.length) process.exitCode = 1;
})();
