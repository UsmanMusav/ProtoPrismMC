'use strict';

/**
 * Версии: разбор javaVersion в профилях Mojang и подъём номера версии
 * лаунчера (scripts/set-version.js). Главное — чтобы цифры нигде не
 * расходились с package.json.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { Versions, componentJavaMajor } = require('../electron/core/versions');
const { bump, replaceVersion, STATIC_FILES } = require('../scripts/set-version');
const { APP_VERSION } = require('../electron/core/launcher');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

/* ---------- javaVersion в профилях ---------- */

test('javaMajor: majorVersion из настоящего профиля Mojang', () => {
  assert.equal(Versions.javaMajor({ javaVersion: { component: 'java-runtime-delta', majorVersion: 21 } }), '21');
  assert.equal(Versions.javaMajor({ javaVersion: { component: 'java-runtime-gamma', majorVersion: 17 } }), '17');
});

test('javaMajor: component вида java-17, а не строка «java-runtime-delta»', () => {
  // Регрессия: раньше возвращалась сама строка, Number() давал NaN
  // и по умолчанию бралась Java 8.
  assert.equal(Versions.javaMajor({ javaVersion: { component: 'java-17' } }), '17');
  assert.equal(Versions.javaMajor({ javaVersion: { component: 'java-runtime-gamma' } }), '17');
  assert.equal(Versions.javaMajor({ javaVersion: { component: 'java-runtime-delta' } }), '21');
});

test('javaMajor: без javaVersion — старые версии на Java 8', () => {
  assert.equal(Versions.javaMajor({}), '8');
  assert.equal(Versions.javaMajor(null), '8');
});

test('componentJavaMajor: мусор не даёт числа', () => {
  assert.equal(componentJavaMajor(''), null);
  assert.equal(componentJavaMajor(null), null);
  assert.equal(componentJavaMajor('garbage'), null);
  assert.equal(componentJavaMajor('java-21'), 21);
  assert.equal(componentJavaMajor('jre-legacy'), 8);
});

/* ---------- подъём версии лаунчера ---------- */

test('bump: patch/minor/major по правилам semver', () => {
  assert.equal(bump('2.1.0', 'patch'), '2.1.1');
  assert.equal(bump('2.1.0', 'minor'), '2.2.0');
  assert.equal(bump('2.1.0', 'major'), '3.0.0');
  assert.equal(bump('2.1.0', '2.3.4'), '2.3.4');
  assert.throws(() => bump('2.1.0', 'nightly'), /Неизвестная часть/);
  assert.throws(() => bump('abc', 'patch'), /Некорректная версия/);
});

test('replaceVersion не задевает соседние числа', () => {
  assert.equal(replaceVersion('ProtoPrismMC-2.1.0-Setup.exe', '2.1.0', '2.1.1'), 'ProtoPrismMC-2.1.1-Setup.exe');
  assert.equal(replaceVersion('скачано с 12.1.0 и 2.1.0', '2.1.0', '2.2.0'), 'скачано с 12.1.0 и 2.2.0');
  assert.equal(replaceVersion('версия 2.1.01 не трогаем', '2.1.0', '9.9.9'), 'версия 2.1.01 не трогаем');
});

test('номер в package.json один во всех статических копиях', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  for (const rel of STATIC_FILES) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    const escaped = pkg.version.replace(/\./g, '\\.');
    const re = new RegExp(`(?<![\\d.])${escaped}(?![\\d.])`);
    assert.match(content, re, `в ${rel} нет текущей версии ${pkg.version}`);
  }
});

test('лаунчер и скриншот сайта читают ту же версию', () => {
  assert.equal(APP_VERSION, pkg.version, 'APP_VERSION в launcher.js разошёлся с package.json');
  const hero = fs.readFileSync(path.join(root, 'site/assets/hero-screenshot.svg'), 'utf8');
  assert.ok(hero.includes(`Minecraft ${pkg.version}`), 'hero-screenshot.svg показывает другую версию');
});
