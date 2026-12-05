'use strict';

/**
 * Мини-сервер для предпросмотра интерфейса в браузере без Electron:
 *   npm run preview  ->  http://localhost:4173
 * Отдаёт src/, assets/ и electron/core/mock.js. Реальный запуск игры
 * недоступен — используется демо-данные.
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

const ALLOWED_DIRS = ['src', 'assets', 'electron/core'];

function resolvePath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const relative = clean === '/' ? 'src/index.html' : clean.replace(/^\/+/, '');
  const absolute = path.resolve(ROOT, relative);
  const allowed = ALLOWED_DIRS.some((dir) => absolute.startsWith(path.join(ROOT, dir) + path.sep));
  if (!allowed) return null;
  return absolute;
}

const server = http.createServer((req, res) => {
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
  console.log(`MatronixLauncher: предпросмотр интерфейса на http://${HOST}:${PORT}`);
  console.log('Это демо-режим: скачивания и запуск игры имитируются.');
});
