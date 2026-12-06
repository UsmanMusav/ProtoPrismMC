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

const RELEASES = [
  {
    tag_name: 'v2.1.0-alpha.1',
    name: 'MatronixLauncher v2.1.0-alpha.1',
    published_at: '2026-12-05T08:00:00Z',
    prerelease: true,
    html_url: 'https://github.com/MatronixOwner/MatronixLauncher/releases/tag/v2.1.0-alpha.1',
    body: 'Тег без собранных файлов.',
    assets: []
  },
  {
    tag_name: 'v2.0.0',
    name: 'MatronixLauncher v2.0.0',
    published_at: '2026-12-01T10:00:00Z',
    prerelease: false,
    html_url: 'https://github.com/MatronixOwner/MatronixLauncher/releases/tag/v2.0.0',
    body: 'Первый стабильный релиз: движок установки версий, Ely.by, Fabric и Forge.',
    assets: [
      { name: 'MatronixLauncher-Setup.exe', size: 90000000, download_count: 120, browser_download_url: 'https://github.com/dl/setup.exe' },
      { name: 'MatronixLauncher-2.0.0-linux-x86_64.AppImage', size: 95400000, download_count: 64, browser_download_url: 'https://github.com/dl/app.AppImage' },
      { name: 'MatronixLauncher-2.0.0-linux-portable.tar.gz', size: 80000000, download_count: 8, browser_download_url: 'https://github.com/dl/portable.tar.gz' },
      { name: 'MatronixLauncher-2.0.0-mac-arm64.dmg', size: 91000000, download_count: 12, browser_download_url: 'https://github.com/dl/mac.dmg' }
    ]
  },
  {
    tag_name: 'v1.1.4',
    name: 'MatronixLauncher v1.1.4',
    published_at: '2026-11-21T09:00:00Z',
    prerelease: false,
    html_url: 'https://github.com/MatronixOwner/MatronixLauncher/releases/tag/v1.1.4',
    body: 'Исправления авторизации Ely.by.',
    assets: [
      { name: 'MatronixLauncher-Setup.exe', size: 88000000, download_count: 40, browser_download_url: 'https://github.com/dl/old-setup.exe' }
    ]
  },
];

const REPO = {
  stargazers_count: 17,
  forks_count: 3,
  open_issues_count: 2,
  pushed_at: '2026-12-05T07:30:00Z',
  language: 'JavaScript',
  license: { spdx_id: 'MIT' }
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
      window.fetch = fetchImpl || (async (url) => {
        const data = String(url).includes('/releases') ? RELEASES : REPO;
        return { ok: true, json: async () => data };
      });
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
    check('Linux: самая свежая сборка с файлами', $('[data-dl="windows"]').href.endsWith('setup.exe'), $('[data-dl="windows"]').href);
    check('Linux: предупреждение о теге без файлов', $('#release-note').hidden === false && /v2\.1\.0/.test($('#release-note').textContent), $('#release-note').textContent);
    check('статистика репозитория отрисована', window.document.querySelectorAll('#repo-stats .repo-stat').length === 4);
    check('скачивания просуммированы', /244/.test(window.document.querySelector('#repo-stats').textContent), window.document.querySelector('#repo-stats').textContent.replace(/\s+/g, ' ').slice(0, 120));
    check('метаданные репозитория', /MIT/.test($('#repo-updated').textContent), $('#repo-updated').textContent);
    check('история релизов отрисована', window.document.querySelectorAll('#release-list .release').length === 3);
    check('pre-release помечен', window.document.querySelector('#release-list .badge-pre') !== null);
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
    check('ошибка API: статистика с ссылкой на GitHub', /GitHub/.test($('#repo-stats').textContent) && window.document.querySelectorAll('#repo-stats .repo-stat').length === 0);
    check('ошибка API: история релизов с ссылкой', /GitHub/.test($('#release-list').textContent));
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

  // 6. Нет файлов в обычных релизах — сайт берёт nightly
  {
    const emptyRelease = {
      tag_name: 'v0.1.0-alpha.15',
      published_at: '2026-11-15T09:43:20Z',
      prerelease: true,
      assets: [],
      body: 'preview'
    };
    const nightly = {
      tag_name: 'nightly',
      published_at: '2026-12-06T10:50:00Z',
      prerelease: true,
      assets: [
        { name: 'MatronixLauncher-2.0.0-Setup.exe', size: 82000000, download_count: 0, browser_download_url: 'https://github.com/dl/nightly-setup.exe' },
        { name: 'MatronixLauncher-2.0.0-Linux-x86_64.AppImage', size: 108000000, download_count: 0, browser_download_url: 'https://github.com/dl/nightly.AppImage' }
      ]
    };
    const { window } = run({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      platform: 'Win32',
      fetchImpl: async (url) => {
        const target = String(url);
        if (target.endsWith('/releases/tags/nightly')) return { ok: true, json: async () => nightly };
        if (target.includes('/releases')) return { ok: true, json: async () => [emptyRelease] };
        if (target === 'https://api.github.com/repos/MatronixOwner/MatronixLauncher') return { ok: true, json: async () => REPO };
        return { ok: false, status: 404, json: async () => ({}) };
      }
    });
    await wait(500);
    const $ = (s) => window.document.querySelector(s);
    check('nightly: кнопка Windows ведёт на nightly-файл', $('[data-dl="windows"]').href.includes('nightly-setup.exe'), $('[data-dl="windows"]').href);
    check('nightly: пояснение показано', $('#release-note').hidden === false && /ночная/i.test($('#release-note').textContent), $('#release-note').textContent);
    check('nightly: версия в пилюле', /nightly/.test($('#version-label').textContent), $('#version-label').textContent);
  }

  // 7. Зеркало включено: ссылки ведут в downloads/, если файл там есть
  {
    const { window } = run({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      platform: 'Linux x86_64',
      fetchImpl: async (url) => {
        const target = String(url);
        if (target.includes('/releases')) return { ok: true, json: async () => RELEASES };
        if (target === 'https://api.github.com/repos/MatronixOwner/MatronixLauncher') {
          return { ok: true, json: async () => REPO };
        }
        if (target.startsWith('downloads/')) {
          const name = decodeURIComponent(target.replace('downloads/', ''));
          const present = name.includes('AppImage');
          return { ok: present, status: present ? 200 : 404, json: async () => ({}) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }
    });
    window.document.documentElement.dataset.mirror = 'on';
    // Повторно запускаем логику сайта с включённым зеркалом.
    delete window.matronix;
    window.eval(fs.readFileSync(path.join(ROOT, 'site/site.js'), 'utf8'));
    await wait(400);
    const $ = (s) => window.document.querySelector(s);
    check('зеркало: linux-ссылка ведёт в downloads/', /\/downloads\/[^/]+\.AppImage$/.test(new window.URL($('[data-dl="linux-appimage"]').href).pathname), $('[data-dl="linux-appimage"]').href);
    check('зеркало: отсутствующий файл — на GitHub', $('[data-dl="windows"]').href.includes('setup.exe'), $('[data-dl="windows"]').href);
    check('зеркало: пояснение в подзаголовке', /зеркало/i.test($('#download-sub').textContent), $('#download-sub').textContent.slice(0, 80));
  }

  // 8. Содержимое страницы
  {
    const { window } = run({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64' });
    await wait();
    const doc = window.document;
    check('есть 3 карточки загрузки', doc.querySelectorAll('.dl-card').length === 3);
    check('есть демо-iframe', doc.querySelector('iframe[title*="Демо"]') !== null);
    check('есть 7 вопросов', doc.querySelectorAll('details.faq').length === 7);
    check('есть секция GitHub', doc.querySelector('#github') !== null);
    check('есть инструкция из исходников', /npm run dist:win/.test(doc.body.textContent));
    check('CSP без inline-скриптов', doc.querySelectorAll('script:not([src])').length === 0);
    const external = [...doc.querySelectorAll('a[target="_blank"]')].every((a) => /^https:\/\//.test(a.href));
    check('внешние ссылки только https', external);
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${failed.length ? '❌' : '✅'} Проверок: ${checks.length}, провалено: ${failed.length}`);
  if (failed.length) process.exitCode = 1;
})();
