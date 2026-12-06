'use strict';

/**
 * Сайт MatronixLauncher: определение ОС и подстановка ссылок на последний
 * релиз из GitHub API. Если API недоступен, остаются ссылки на страницу релизов.
 */
(function () {
  const REPO = 'MatronixOwner/MatronixLauncher';
  const RELEASES_URL = `https://github.com/${REPO}/releases`;
  const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  /* ---------- Определение платформы ---------- */

  function detectOS() {
    const ua = navigator.userAgent || '';
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return 'mobile';
    if (/Win/i.test(platform) || /Windows/i.test(ua)) return 'windows';
    if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return 'macos';
    if (/Linux|X11|Ubuntu|Fedora/i.test(platform) || /Linux/i.test(ua)) return 'linux';
    return 'unknown';
  }

  const OS_NAMES = {
    windows: 'Windows',
    linux: 'Linux',
    macos: 'macOS',
    mobile: 'телефон',
    unknown: 'вашу систему'
  };

  const os = detectOS();

  function applyOS() {
    const label = {
      windows: 'Скачать для Windows',
      linux: 'Скачать для Linux',
      macos: 'Скачать для macOS',
      mobile: 'Скачать для ПК',
      unknown: 'Скачать лаунчер'
    }[os];

    $('#main-download-label').textContent = label;
    $('#main-download').dataset.os = os;

    const hint = {
      windows: 'Для Windows 10/11 (64-bit) — установщик .exe, ярлык появится на рабочем столе.',
      linux: 'Для Linux — AppImage (просто сделайте файл исполняемым). Есть портативный .tar.gz.',
      macos: 'Для macOS 11+ (Intel и Apple Silicon). Первый запуск: правый клик → «Открыть».',
      mobile: 'На телефоне лаунчер не запускается. Откройте сайт на компьютере или выберите систему ниже.',
      unknown: 'Выберите свою систему ниже: Windows, Linux или macOS.'
    }[os];
    $('#os-hint').textContent = hint;

    $$('.dl-card').forEach((card) => {
      const recommended = card.dataset.os === os;
      card.classList.toggle('recommended', recommended);
      const tag = card.querySelector('.tag');
      if (tag) tag.hidden = !recommended;
    });

    // Кнопка в шапке и внизу ведут на конкретный файл нужной системы.
    $('#cta-download').dataset.os = os;
  }

  /* ---------- Ссылки на релиз ---------- */

  function pickAsset(assets, patterns) {
    for (const pattern of patterns) {
      const found = assets.find((asset) => pattern.test(asset.name));
      if (found) return found;
    }
    return null;
  }

  function sizeLabel(bytes) {
    if (!bytes) return '';
    const mb = bytes / 1024 / 1024;
    return mb >= 1 ? `${mb.toFixed(1)} МБ` : `${Math.round(bytes / 1024)} КБ`;
  }

  function setLink(selector, asset) {
    const el = $(selector);
    if (!el || !asset) return;
    el.href = asset.browser_download_url;
    el.title = `${asset.name} · ${sizeLabel(asset.size)}`;
  }

  function setMeta(selector, asset, suffix) {
    const el = $(selector);
    if (!el || !asset) return;
    el.dataset.href = asset.browser_download_url;
    el.textContent = `${asset.name} · ${sizeLabel(asset.size)}`.trim();
    el.title = suffix ? `${asset.name}\n${suffix}` : asset.name;
  }

  function renderRelease(release) {
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const exe = pickAsset(assets, [/Setup.*\.exe$/i, /\.exe$/i]);
    const appImage = pickAsset(assets, [/\.AppImage$/i]);
    const tar = pickAsset(assets, [/portable.*\.tar\.gz$/i, /\.tar\.gz$/i]);
    const dmg = pickAsset(assets, [/\.dmg$/i]);
    const zip = pickAsset(assets, [/mac.*\.zip$/i, /\.zip$/i]);

    setLink('[data-dl="windows"]', exe);
    setLink('[data-dl="linux-appimage"]', appImage || tar);
    setLink('[data-dl="linux-tar"]', tar || appImage);
    setLink('[data-dl="macos"]', dmg || zip);
    setMeta('[data-meta="windows"]', exe, 'Установщик: мастер установки и ярлык');
    setMeta('[data-meta="linux"]', appImage || tar, 'Сделайте файл исполняемым: chmod +x');
    setMeta('[data-meta="macos"]', dmg || zip, 'Первый запуск: правый клик → «Открыть»');

    const date = release.published_at ? new Date(release.published_at) : null;
    const dateLabel = date ? date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    $('#release-info').textContent = `Последний релиз: ${release.tag_name || release.name}${dateLabel ? ' от ' + dateLabel : ''}`;

    $('#version-label').textContent = `Версия ${release.tag_name || release.name}${dateLabel ? ' · ' + dateLabel : ''}`;
    $('#download-sub').textContent = `Файлы берутся из официального релиза ${release.tag_name || ''} на GitHub.`;

    // Прямые ссылки на скачивание для выбранной системы.
    const map = { windows: exe, linux: appImage || tar, macos: dmg || zip };
    const direct = map[os];
    if (direct) {
      $('#main-download').href = direct.browser_download_url;
      $('#cta-download').href = direct.browser_download_url;
    }
  }

  function renderStale(reason) {
    const pill = $('#version-pill');
    pill.classList.add('stale');
    $('#version-label').textContent = 'Смотреть последнюю версию на GitHub';
    $('#release-info').textContent = 'Не удалось получить данные о релизе — ссылки ведут на страницу всех релизов.';
    $('#download-sub').textContent = 'Ссылки ведут на официальную страницу релизов на GitHub.';
    console.warn('[site] релиз не загружен:', reason);
  }

  async function loadRelease() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const release = await res.json();
      if (!release || !release.tag_name) throw new Error('пустой ответ');
      renderRelease(release);
    } catch (err) {
      renderStale(err.message);
    }
  }

  /* ---------- Мелочи интерфейса ---------- */

  function setupNav() {
    const nav = $('#nav');
    const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 10);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    // Верхняя кнопка «Скачать» тоже ведёт на файл нужной ОС.
    $('#nav-download').dataset.os = os;
  }

  function setupTracking() {
    // Никаких внешних аналитик: только локальные события для отладки.
    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[data-dl], #main-download, #cta-download, .window-play');
      if (!link) return;
      const name = link.getAttribute('data-dl') || link.id || 'demo';
      console.info('[site] клик по загрузке:', name, link.href);
    });
  }

  function setupYear() {
    const el = $('#year');
    if (el) el.textContent = String(new Date().getFullYear());
  }

  applyOS();
  setupNav();
  setupTracking();
  setupYear();
  loadRelease();

  // Открытие демо на весь экран в новой вкладке без блокировщиков.
  $$('.window-play, .demo-open').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      // Обычная навигация по href="#demo" оставлена как фолбэк.
    });
  });
})();
