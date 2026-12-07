'use strict';

/**
 * Обновляет номер версии лаунчера во всех местах, где он прописан статически.
 * Запуск: node scripts/set-version.js patch|minor|major  (или явно x.y.z)
 *
 * Источник истины — package.json. Динамические места (app:info, launcher_version,
 * сайт) читают его в рантайме, здесь правятся только статические копии:
 * README, дефолт в index.html, демо-бэкенд и скриншот сайта.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

/** Файлы, в которых номер версии продублирован текстом. */
const STATIC_FILES = [
  'README.md',
  'src/index.html',
  'electron/core/mock.js'
];

/** Поднимает версию: patch → 2.0.1, minor → 2.1.0, major → 3.0.0. */
function bump(current, part) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(current).trim());
  if (!m) throw new Error(`Некорректная версия в package.json: ${current}`);
  let major = Number(m[1]);
  let minor = Number(m[2]);
  let patch = Number(m[3]);
  if (part === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (part === 'minor') {
    minor += 1;
    patch = 0;
  } else if (part === 'patch') {
    patch += 1;
  } else if (/^\d+\.\d+\.\d+$/.test(part)) {
    return part;
  } else {
    throw new Error(`Неизвестная часть версии: ${part} (нужно patch, minor, major или x.y.z)`);
  }
  return `${major}.${minor}.${patch}`;
}

/**
 * Заменяет старую версию на новую, не задевая соседние числа
 * («12.0.0» не должно превратиться в «12.2.1.0»).
 */
function replaceVersion(content, oldVersion, newVersion) {
  const escaped = oldVersion.replace(/\./g, '\\.');
  const re = new RegExp(`(?<![\\d.])${escaped}(?![\\d.])`, 'g');
  return content.replace(re, newVersion);
}

/** Правит все статические файлы и package.json, возвращает список изменённых. */
function apply(root, newVersion) {
  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const oldVersion = pkg.version;
  if (oldVersion === newVersion) return [];
  const changed = [];

  pkg.version = newVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  changed.push('package.json');

  for (const rel of STATIC_FILES) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const before = fs.readFileSync(file, 'utf8');
    const after = replaceVersion(before, oldVersion, newVersion);
    if (after !== before) {
      fs.writeFileSync(file, after);
      changed.push(rel);
    }
  }

  // Скриншот сайта: текст «Minecraft x.y.z» собирается из package.json.
  try {
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-hero.js')], { stdio: 'ignore' });
    changed.push('site/assets/hero-screenshot.svg');
  } catch (err) {
    console.warn(`Скриншот сайта не перерисован: ${err.message}`);
  }

  return changed;
}

if (require.main === module) {
  const part = process.argv[2] || 'patch';
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const next = bump(pkg.version, part);
  const changed = apply(ROOT, next);
  if (!changed.length) {
    console.log(`Версия уже ${next} — менять нечего.`);
  } else {
    console.log(`Версия ${pkg.version} → ${next}`);
    console.log(`Обновлено: ${changed.join(', ')}`);
  }
}

module.exports = { bump, replaceVersion, apply, STATIC_FILES };
