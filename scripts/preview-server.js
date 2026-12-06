'use strict';

/**
 * Мини-сервер статики без зависимостей:
 *   npm run preview  ->  http://localhost:4173
 *   /      — сайт установки (site/)
 *   /app/  — демо интерфейса лаунчера (src/ + electron/core/mock.js)
 * Раздаются только site/, src/, assets/ и electron/core/.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const ALLOWED_DIRS = ['src', 'assets', 'site', 'electron/core'];

function resolvePath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const relative = clean === '/' ? 'site/index.html' : clean.replace(/^\/+/, '');
  let absolute = path.resolve(ROOT, relative);
  // Каталог -> index.html
  try {
    if (fs.existsSync(absolute) && fs.statSync(absolute).isDirectory()) {
      absolute = path.join(absolute, 'index.html');
    }
  } catch {
    /* ignore */
  }
  const allowed = ALLOWED_DIRS.some((dir) => absolute.startsWith(path.join(ROOT, dir) + path.sep));
  if (!allowed) return null;
  return absolute;
}

const server = http.createServer((req, res) => {
  // Сайт доступен с корня: /  -> site/index.html, /app/ -> демо лаунчера.
  if (req.url === '/' || req.url === '/index.html') {
    req.url = '/site/index.html';
  } else if (req.url === '/app' || req.url === '/app/') {
    req.url = '/src/index.html';
  } else if (req.url.startsWith('/app/')) {
    // Относительные пути из src/index.html приходят как /app/styles.css и т.п.
    req.url = '/src/' + req.url.slice('/app/'.length);
  } else if (req.url === '/favicon.ico') {
    req.url = '/site/favicon.ico';
  } else if (/^\/(styles\.css|site\.js|assets\/|favicon\.ico)/.test(req.url)) {
    // Относительные ссылки из site/index.html при открытии с корня.
    req.url = '/site' + req.url;
  }
  const file = resolvePath(req.url || '/');
  if (!file) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Доступ только к src/, assets/ и electron/core/');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Файл не найден: ' + req.url);
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Сайт:      http://${HOST}:${PORT}/`);
  console.log(`Демо:      http://${HOST}:${PORT}/app/`);
  console.log('Демо-режим: скачивания и запуск игры имитируются.');
});
