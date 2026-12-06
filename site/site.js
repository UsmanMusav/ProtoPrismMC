'use strict';

/**
 * Сайт ProtoPrismMC. Все данные — из публичного GitHub API:
 * статистика репозитория и история релизов. Если API недоступен,
 * страница остаётся рабочей и ведёт на страницу релизов.
 */
(function () {
  const REPO = 'UsmanMusav/ProtoPrismMC';
  const GITHUB = `https://github.com/${REPO}`;
  const API = `https://api.github.com/repos/${REPO}`;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  /* ---------- Платформа ---------- */

  function detectOS() {
    const ua = navigator.userAgent || '';
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return 'mobile';
    if (/Win/i.test(platform) || /Windows/i.test(ua)) return 'windows';
    if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return 'macos';
    if (/Linux|X11|Ubuntu|Fedora/i.test(platform) || /Linux/i.test(ua)) return 'linux';
    return 'unknown';
  }

  const os = detectOS();

  function applyOS() {
    const labels = {
      windows: 'Скачать для Windows',
      linux: 'Скачать для Linux',
      macos: 'Скачать для macOS',
      mobile: 'Скачать для ПК',
      unknown: 'Скачать лаунчер'
    };
    const hints = {
      windows: 'Для Windows 10/11 (64-bit) — установщик .exe, ярлык появится на рабочем столе.',
      linux: 'Для Linux — AppImage (просто сделайте файл исполняемым). Есть портативный .tar.gz.',
      macos: 'Для macOS 11+ (Intel и Apple Silicon). Первый запуск: правый клик → «Открыть».',
      mobile: 'На телефоне лаунчер не запускается. Откройте сайт на компьютере или выберите систему ниже.',
      unknown: 'Выберите свою систему ниже: Windows, Linux или macOS.'
    };

    $('#main-download-label').textContent = labels[os];
    $('#main-download').dataset.os = os;
    $('#os-hint').textContent = hints[os];

    $$('.dl-card').forEach((card) => {
      const recommended = card.dataset.os === os;
      card.classList.toggle('recommended', recommended);
      const tag = card.querySelector('.tag');
      if (tag) tag.hidden = !recommended;
    });
  }

  /* ---------- Помощники ---------- */

  function pickAsset(assets, patterns) {
    for (const pattern of patterns) {
      const found = (assets || []).find((asset) => pattern.test(asset.name));
      if (found) return found;
    }
    return null;
  }

  function sizeLabel(bytes) {
    if (!bytes) return '';
    const mb = bytes / 1024 / 1024;
    return mb >= 1 ? `${mb.toFixed(1)} МБ` : `${Math.round(bytes / 1024)} КБ`;
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function plural(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
    return many;
  }

  /**
   * Ссылка на файл. Если на сайте есть зеркало релиза (папка downloads/,
   * её наполняет workflow Pages), используем его — так скачивание не зависит
   * от ограничений GitHub. Иначе ведём прямо на GitHub.
   */
  function isSafeAssetName(name) {
    return Boolean(name) && !name.includes('/') && !name.includes('\\') && !name.includes('..');
  }

  async function probeMirror(assets) {
    const enabled = document.documentElement.dataset.mirror !== 'off' && window.location.protocol !== 'file:';
    if (!enabled || !assets.length) return new Set();

    const names = [...new Set(assets.map((asset) => asset.name).filter(isSafeAssetName))];
    const found = await Promise.all(names.map(async (name) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const res = await fetch(`downloads/${encodeURIComponent(name)}`, {
          method: 'HEAD',
          signal: controller.signal
        });
        return res.ok ? name : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }));
    return new Set(found.filter(Boolean));
  }

  function assetHref(asset, mirrored) {
    if (!asset) return null;
    if (mirrored.has(asset.name)) return `downloads/${encodeURIComponent(asset.name)}`;
    return asset.browser_download_url;
  }

  function setLink(selector, asset, mirrored) {
    const el = $(selector);
    if (!el || !asset) return;
    el.href = assetHref(asset, mirrored);
    el.title = `${displayName(asset.name)} · ${sizeLabel(asset.size)}`.trim();
  }

  /** В старых релизах файлы назывались иначе — показываем актуальное имя. */
  function displayName(name) {
    return String(name || '').replace(/Matronix(Prism)?Launcher/gi, 'ProtoPrismMC');
  }

  function setMeta(selector, asset, suffix) {
    const el = $(selector);
    if (!el || !asset) return;
    el.textContent = `${displayName(asset.name)} · ${sizeLabel(asset.size)}`.trim();
    el.title = suffix ? `${asset.name}\n${suffix}` : asset.name;
  }

  /** Свежий релиз может быть без файлов — берём последний, где есть сборки. */
  function pickRelease(releases) {
    const withAssets = releases.filter((release) => (release.assets || []).length > 0);
    return {
      best: withAssets[0] || releases[0] || null,
      newest: releases[0] || null,
      withAssets
    };
  }

  /* ---------- Отрисовка ---------- */

  function renderAssets(release, mirrored = new Set()) {
    if (!release) return;
    const assets = release.assets || [];
    const exe = pickAsset(assets, [/Setup.*\.exe$/i, /\.exe$/i]);
    const appImage = pickAsset(assets, [/\.AppImage$/i]);
    const tar = pickAsset(assets, [/portable.*\.tar\.gz$/i, /\.tar\.gz$/i]);
    const dmg = pickAsset(assets, [/\.dmg$/i]);
    const zip = pickAsset(assets, [/mac.*\.zip$/i, /\.zip$/i]);

    setLink('[data-dl="windows"]', exe, mirrored);
    setLink('[data-dl="linux-appimage"]', appImage || tar, mirrored);
    setLink('[data-dl="linux-tar"]', tar || appImage, mirrored);
    setLink('[data-dl="macos"]', dmg || zip, mirrored);
    setMeta('[data-meta="windows"]', exe, 'Установщик: мастер установки и ярлык');
    setMeta('[data-meta="linux"]', appImage || tar, 'Сделайте файл исполняемым: chmod +x');
    setMeta('[data-meta="macos"]', dmg || zip, 'Первый запуск: правый клик → «Открыть»');

    const direct = { windows: exe, linux: appImage || tar, macos: dmg || zip }[os];
    if (direct) {
      const href = assetHref(direct, mirrored);
      $('#main-download').href = href;
      $('#cta-download').href = href;
      $('#main-download').title = `${displayName(direct.name)} · ${sizeLabel(direct.size)}`.trim();
    }
  }

  function renderReleaseList(releases) {
    const list = $('#release-list');
    if (!list) return;
    const visible = releases.slice(0, 6);
    if (!visible.length) {
      list.innerHTML = '<p class="muted">Релизов пока нет — загляните на GitHub.</p>';
      return;
    }
    list.innerHTML = visible.map((release) => {
      const downloads = (release.assets || []).reduce((sum, asset) => sum + (asset.download_count || 0), 0);
      const files = (release.assets || []).length;
      const notes = String(release.body || '').trim();
      const shortNotes = notes.length > 180 ? `${notes.slice(0, 180).trimEnd()}…` : notes;
      return `
        <article class="release">
          <div class="release-head">
            <div>
              <h3>${escapeHtml(release.tag_name || release.name || 'релиз')}
                ${release.prerelease ? '<span class="badge-pre">pre-release</span>' : ''}
              </h3>
              <p class="release-date">${escapeHtml(formatDate(release.published_at))}</p>
            </div>
            <div class="release-stats">
              ${files ? `<span>${files} ${plural(files, 'файл', 'файла', 'файлов')}</span>` : '<span class="muted">без файлов</span>'}
              ${downloads ? `<span>${downloads} ${plural(downloads, 'скачивание', 'скачивания', 'скачиваний')}</span>` : ''}
            </div>
          </div>
          ${shortNotes ? `<p class="release-notes">${escapeHtml(shortNotes)}</p>` : ''}
          <a class="release-link" href="${escapeHtml(release.html_url || GITHUB + '/releases')}" target="_blank" rel="noopener">Страница релиза на GitHub ↗</a>
        </article>
      `;
    }).join('');
  }

  function renderRepoStats(repo) {
    const box = $('#repo-stats');
    if (!box) return;
    const totalDownloads = Number(box.dataset.downloads || 0);
    const items = [
      { value: repo.stargazers_count || 0, label: plural(repo.stargazers_count || 0, 'звезда', 'звезды', 'звёзд'), ico: '★' },
      { value: repo.forks_count || 0, label: plural(repo.forks_count || 0, 'форк', 'форка', 'форков'), ico: '⑂' },
      { value: totalDownloads, label: plural(totalDownloads, 'скачивание', 'скачивания', 'скачиваний'), ico: '↓' },
      { value: (repo.open_issues_count || 0), label: plural(repo.open_issues_count || 0, 'обсуждение', 'обсуждения', 'обсуждений'), ico: '◌' }
    ];
    box.innerHTML = items.map((item) => `
      <div class="repo-stat">
        <span class="repo-stat-ico">${item.ico}</span>
        <b>${item.value}</b>
        <small>${escapeHtml(item.label)}</small>
      </div>
    `).join('');
    const updated = $('#repo-updated');
    if (updated && repo.pushed_at) {
      updated.textContent = `Обновлено ${formatDate(repo.pushed_at)} · ${repo.language || 'JavaScript'} · ${repo.license && repo.license.spdx_id ? repo.license.spdx_id : 'лицензия в репозитории'}`;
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

  async function renderRelease(releases) {
    const { best, newest, withAssets } = pickRelease(releases);
    if (!best) return;

    const mirrored = await probeMirror(best.assets || []);
    renderAssets(best, mirrored);

    const totalDownloads = releases.reduce(
      (sum, release) => sum + (release.assets || []).reduce((inner, asset) => inner + (asset.download_count || 0), 0),
      0
    );
    const stats = $('#repo-stats');
    if (stats) stats.dataset.downloads = String(totalDownloads);

    const bestDate = formatDate(best.published_at);
    $('#release-info').textContent = `Сборка ${best.tag_name}${bestDate ? ' от ' + bestDate : ''} · всего ${totalDownloads} ${plural(totalDownloads, 'скачивание', 'скачивания', 'скачиваний')}`;
    $('#download-sub').textContent = mirrored.size
      ? `Файлы релиза ${best.tag_name} раздаются прямо с этого сайта (зеркало GitHub Releases), оригиналы — на GitHub.`
      : `Файлы берутся из релиза ${best.tag_name} на GitHub.`;

    if (best.tag_name === 'nightly') {
      const note = $('#release-note');
      if (note) {
        note.hidden = false;
        note.textContent = 'Сейчас раздаётся ночная сборка (каждый прогон CI пересобирает её). Стабильный релиз появится после тега v* в main.';
      }
    }

    let pill = `Версия ${best.tag_name === 'nightly' ? 'nightly · ' + bestDate : best.tag_name + (bestDate ? ' · ' + bestDate : '')}`;
    if (newest && newest.tag_name !== best.tag_name && !withAssets.some((r) => r.tag_name === newest.tag_name)) {
      pill = `Сборка ${best.tag_name} · ${bestDate}`;
      const note = $('#release-note');
      if (note) {
        note.hidden = false;
        note.textContent = `Свежий тег ${newest.tag_name} пока без файлов — кнопки ведут на последнюю сборку с установщиком.`;
      }
    }
    $('#version-label').textContent = pill;

    renderReleaseList(releases);
  }

  function renderStale(reason) {
    const pill = $('#version-pill');
    if (pill) pill.classList.add('stale');
    const version = $('#version-label');
    if (version) version.textContent = 'Смотреть последнюю версию на GitHub';
    const info = $('#release-info');
    if (info) info.textContent = 'Не удалось получить данные о релизах — все ссылки ведут на страницу релизов на GitHub.';
    const sub = $('#download-sub');
    if (sub) sub.textContent = 'Ссылки ведут на официальную страницу релизов на GitHub.';
    const list = $('#release-list');
    if (list) {
      list.innerHTML = `<p class="muted">История релизов недоступна без сети. <a href="${GITHUB}/releases" target="_blank" rel="noopener">Открыть на GitHub ↗</a></p>`;
    }
    const stats = $('#repo-stats');
    if (stats) stats.innerHTML = `<p class="muted small">Статистика репозитория недоступна. <a href="${GITHUB}" target="_blank" rel="noopener">Открыть GitHub ↗</a></p>`;
    const note = $('#release-note');
    if (note) note.hidden = true;
    console.warn('[site] GitHub API недоступен:', reason);
  }

  /* ---------- Загрузка данных ---------- */

  // Кеш в localStorage: экономит лимит GitHub API (60 запросов/час на IP)
  // и позволяет показать последние известные данные без сети.
  const CACHE_PREFIX = 'protoprism:gh:';
  const CACHE_TTL = 15 * 60 * 1000;

  function readCache(url, { ignoreTtl = false } = {}) {
    try {
      const raw = window.localStorage.getItem(CACHE_PREFIX + url);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !('value' in parsed)) return null;
      if (!ignoreTtl && Date.now() - parsed.time > CACHE_TTL) return null;
      return parsed.value;
    } catch {
      return null;
    }
  }

  function writeCache(url, value) {
    try {
      window.localStorage.setItem(CACHE_PREFIX + url, JSON.stringify({ time: Date.now(), value }));
    } catch {
      /* приватный режим или переполнение — не критично */
    }
  }

  async function getJson(url) {
    const cached = readCache(url);
    if (cached) return cached;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      writeCache(url, data);
      return data;
    } catch (err) {
      const stale = readCache(url, { ignoreTtl: true });
      if (stale) {
        console.info('[site] GitHub API недоступен, показываю кеш:', err.message);
        return stale;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadGitHub() {
    const results = await Promise.allSettled([
      getJson(`${API}/releases?per_page=10`),
      getJson(API)
    ]);

    // Если ни в одном обычном релизе нет файлов, ищем ночную сборку.
    try {
      const releases = results[0].status === 'fulfilled' ? results[0].value : [];
      const hasAssets = Array.isArray(releases) && releases.some((r) => (r.assets || []).length > 0);
      if (!hasAssets) {
        const nightly = await getJson(`${API}/releases/tags/nightly`).catch(() => null);
        if (nightly && (nightly.assets || []).length) {
          results[0] = { status: 'fulfilled', value: [nightly, ...(Array.isArray(releases) ? releases : [])] };
        }
      }
    } catch {
      /* остаются обычные релизы */
    }

    const [releasesResult, repoResult] = results;

    if (releasesResult.status === 'fulfilled' && Array.isArray(releasesResult.value) && releasesResult.value.length) {
      try {
        await renderRelease(releasesResult.value);
      } catch (err) {
        renderStale(err.message);
      }
    } else {
      renderStale(releasesResult.status === 'rejected' ? releasesResult.reason.message : 'релизов нет');
    }

    if (repoResult.status === 'fulfilled' && repoResult.value) {
      // Скачивания приходят из релизов — считаем их до отрисовки статистики.
      const releases = releasesResult.status === 'fulfilled' && Array.isArray(releasesResult.value) ? releasesResult.value : [];
      const total = releases.reduce(
        (sum, release) => sum + (release.assets || []).reduce((inner, asset) => inner + (asset.download_count || 0), 0),
        0
      );
      const stats = $('#repo-stats');
      if (stats) stats.dataset.downloads = String(total);
      renderRepoStats(repoResult.value);
    }
  }

  /* ---------- Мелочи ---------- */

  function setupNav() {
    const nav = $('#nav');
    if (!nav) return;
    const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 10);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    const navDownload = $('#nav-download');
    if (navDownload) navDownload.dataset.os = os;
  }

  function setupYear() {
    const el = $('#year');
    if (el) el.textContent = String(new Date().getFullYear());
  }

  applyOS();
  setupNav();
  setupYear();
  loadGitHub();
})();
