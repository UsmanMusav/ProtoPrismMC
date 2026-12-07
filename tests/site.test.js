'use strict';

/**
 * Согласованность сайта и лаунчера:
 * — ссылки на GitHub ведут в правильный репозиторий;
 * — копии иконки/скриншота не устарели относительно assets/;
 * — в странице нет inline-скриптов и небезопасных ссылок;
 * — сервер предпросмотра отдаёт нужные маршруты;
 * — скрипт hero-скриншота синтаксически корректен.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
const siteJs = fs.readFileSync(path.join(root, 'site/site.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('ссылки на GitHub ведут в известные репозитории проекта', () => {
  const ALLOWED = ['UsmanMusav/ProtoPrismMC'];
  const links = [...html.matchAll(/https:\/\/github\.com\/([^\s"'<]+)/g)].map((m) => m[1]);
  assert.ok(links.length > 0);
  for (const link of links) {
    assert.ok(ALLOWED.some((repo) => link.startsWith(repo)), `неожиданная ссылка: ${link}`);
  }
  assert.match(siteJs, /const REPO = 'UsmanMusav\/ProtoPrismMC'/);
});

test('у сайта свежая копия иконки (квадрат ≤512, не старая серая)', () => {
  const b = fs.readFileSync(path.join(root, 'site/assets/icon.png'));
  assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'это должен быть PNG');
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  const colorType = b[25];
  assert.equal(width, height, 'иконка должна быть квадратной');
  assert.ok(width <= 512, 'для сайта — не больше 512px, иначе лишний вес');
  // Старая иконка была чёрно-белой (color type 0) — новая обязана быть цветной.
  assert.notEqual(colorType, 0, 'цветная иконка, а не серый скан');
});

test('hero-скриншот существует и является корректным SVG', () => {
  const file = path.join(root, 'site/assets/hero-screenshot.svg');
  const svg = fs.readFileSync(file, 'utf8');
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /<svg[^>]+width="1280"[^>]+height="820"/);
  assert.match(html, /assets\/hero-screenshot\.svg/);
});

test('CSP сайта разрешает GitHub API и локальные HEAD-запросы зеркала', () => {
  assert.ok(html.includes("connect-src https://api.github.com"), 'connect-src должен разрешать GitHub API');
  assert.ok(html.includes('data-mirror="off"'), 'зеркало по умолчанию выключено (для локальной разработки)');
  assert.match(siteJs, /localStorage/, 'есть кеш ответов GitHub API');
  assert.match(siteJs, /probeMirror/);
});

test('в странице нет inline-скриптов, стилей и обработчиков', () => {
  assert.equal(html.match(/<script(?![^>]*\bsrc=)[^>]*>/g), null, 'inline <script> запрещены CSP');
  assert.equal(html.match(/\son\w+=/g), null, 'inline-обработчики событий не используются');
  assert.equal(html.match(/<style/g), null, 'стили только в styles.css');
});

test('внешние ссылки открываются в новой вкладке с rel=noopener', () => {
  const anchors = [...html.matchAll(/<a\b[^>]*href="https?:\/\/[^"]+"[^>]*>/g)].map((m) => m[0]);
  assert.ok(anchors.length >= 5);
  for (const anchor of anchors) {
    assert.match(anchor, /target="_blank"/);
    assert.match(anchor, /rel="noopener"/);
  }
});

test('favicon есть и подключён (иначе 404 в консоли)', () => {
  assert.ok(fs.existsSync(path.join(root, 'site/favicon.ico')), 'нужен site/favicon.ico');
  assert.match(html, /rel="icon" href="favicon\.ico"/);
  const server = fs.readFileSync(path.join(root, 'scripts/preview-server.js'), 'utf8');
  assert.ok(server.includes("'/favicon.ico'"), 'сервер предпросмотра отдаёт favicon');
});

test('все локальные ресурсы существуют', () => {
  const refs = [...html.matchAll(/(?:src|href)="(?!#|https?:)([^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 4);
  for (const ref of refs) {
    const target = path.join(root, 'site', ref);
    // "app/" — маршрут демо на сервере предпросмотра, собирается из src/.
    if (ref.endsWith('/')) {
      assert.equal(ref, 'app/', 'неизвестный каталог-маршрут');
      continue;
    }
    assert.ok(fs.existsSync(target), `нет файла site/${ref}`);
  }
});

test('сервер предпросмотра раздаёт сайт, демо и статику', () => {
  const server = fs.readFileSync(path.join(root, 'scripts/preview-server.js'), 'utf8');
  assert.match(server, /'site'/);
  assert.match(server, /'\/app\/'/);
  assert.match(server, /site\/index\.html/);
});

test('скрипт генерации hero-скриншота корректен и пересоздаёт файл', () => {
  const scriptPath = path.join(root, 'scripts/make-hero.js');
  execFileSync(process.execPath, ['--check', scriptPath], { stdio: 'pipe' });
  const asset = path.join(root, 'site/assets/hero-screenshot.svg');
  const before = fs.readFileSync(asset, 'utf8');
  execFileSync(process.execPath, [scriptPath], { stdio: 'pipe' });
  const after = fs.readFileSync(asset, 'utf8');
  assert.equal(before, after, 'скриншот воспроизводим');
});

test('в README описан сайт и npm-скрипты', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /site\//);
  assert.match(readme, /npm run test:site/);
  assert.equal(pkg.scripts['test:site'], 'node scripts/smoke-site.js');
  assert.ok(fs.existsSync(path.join(root, '.github/workflows/pages.yml')));
  const pages = fs.readFileSync(path.join(root, '.github/workflows/pages.yml'), 'utf8');
  assert.match(pages, /actions\/deploy-pages/);
  assert.match(pages, /enablement: true/);
  assert.match(pages, /gh release download/, 'файлы релиза зеркалируются на сайт');
  assert.ok(pages.includes('data-mirror="on"'), 'зеркало включается только при наличии файлов');
  assert.match(pages, /cp src\/index\.html/);
  assert.match(pages, /electron\/core\/mock\.js/);
  assert.ok(pages.includes('sed -i'), 'Pages-копия переписывает относительные пути');
  assert.ok(pages.includes('assets/#g'), 'sed должен менять ../assets/');
  assert.ok(pages.includes('electron/core/'), 'sed должен менять ../electron/core/');
});
