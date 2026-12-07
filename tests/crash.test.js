'use strict';

/**
 * Диагностика падений: пользователь не должен гадать, почему «игра не
 * запускается». Проверяем распознавание частых причин и выбор Java.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  analyzeCrash,
  describeExit,
  excerptAround,
  latestCrashReport,
  readLogTail,
  parseJavaMajor,
  javaMajorFromOutput,
  requiredJavaMajor
} = require('../electron/core/crash');

test('нехватка ОЗУ распознаётся с советом поднять лимит', () => {
  const result = analyzeCrash({ log: 'java.lang.OutOfMemoryError: Java heap space', exitCode: 1 });
  assert.equal(result.crashed, true);
  assert.equal(result.title, 'Не хватает оперативной памяти');
  assert.match(result.causes[0].fix, /ОЗУ/);
});

test('несовпадение версии Java — главная причина падения запуска', () => {
  const crash = `java.lang.UnsupportedClassVersionError: net/minecraft/client/main/Main has been compiled by a more recent version of the Java Runtime`;
  const result = analyzeCrash({ crash, exitCode: 1 });
  assert.equal(result.causes[0].code, 'java-version');
  assert.match(result.causes[0].fix, /Java/);
});

test('конфликт миксинов и отсутствие зависимости различаются', () => {
  const mixin = analyzeCrash({ log: 'Mixin apply failed: sodium.mixins.json -> InvalidInjectionException', exitCode: -1 });
  assert.equal(mixin.causes[0].code, 'mixin');

  const dep = analyzeCrash({
    log: 'net.fabricmc.loader.impl.FormattedException: Missing or unsupported mandatory dependencies: mod id create requires fabric-api',
    exitCode: 1
  });
  assert.equal(dep.causes[0].code, 'mod-dependency');
});

test('«Could not find or load main class» объясняется как неполный загрузчик', () => {
  const result = analyzeCrash({
    log: 'Error: Could not find or load main class net.fabricmc.loader.impl.launch.knot.KnotClient',
    exitCode: 1
  });
  assert.equal(result.causes[0].code, 'loader-missing');
  assert.match(result.causes[0].fix, /Переустановить загрузчик/);
});

test('неизвестная ошибка всё равно даёт понятный текст и код выхода', () => {
  const result = analyzeCrash({ log: 'что-то пошло не так', exitCode: 3 });
  assert.equal(result.crashed, true);
  assert.equal(result.causes[0].code, 'unknown');
  assert.match(result.causes[0].reason, /код завершения 3/);
});

test('штатный выход не считается крашем', () => {
  const result = analyzeCrash({ log: 'Stopping!', exitCode: 0 });
  assert.equal(result.crashed, false);
  assert.equal(result.causes.length, 0);
  assert.equal(result.title, 'Игра закрыта');
});

test('основная причина идёт первой, остальные — следом', () => {
  const log = [
    'java.lang.OutOfMemoryError: Java heap space',
    'Caused by: java.lang.NoSuchMethodError: foo'
  ].join('\n');
  const result = analyzeCrash({ log, exitCode: 1 });
  assert.equal(result.causes[0].code, 'out-of-memory');
  assert.ok(result.causes.length > 1);
  assert.ok(result.causes.length <= 3, 'не больше трёх причин');
});

test('коды выхода Windows переводятся на русский', () => {
  assert.match(describeExit({ code: -1073741819 }).text, /драйвер/);
  assert.match(describeExit({ code: 0 }).text, /нормально/);
  assert.match(describeExit({ signal: 'SIGKILL' }).text, /SIGKILL/);
});

test('excerptAround показывает строки вокруг ошибки', () => {
  const text = Array.from({ length: 40 }, (_v, i) => `line-${i}`).join('\n');
  const excerpt = excerptAround(text, /line-25/, 4);
  assert.match(excerpt, /line-25/);
  assert.ok(!excerpt.includes('line-0'));
});

test('мажор Java разбирается и для 1.8, и для 21', () => {
  assert.equal(parseJavaMajor('1.8.0_411'), 8);
  assert.equal(parseJavaMajor('21.0.5'), 21);
  assert.equal(parseJavaMajor('17'), 17);
  assert.equal(parseJavaMajor(''), null);
  assert.equal(javaMajorFromOutput('openjdk version "21.0.5" 2024-10-15'), 21);
  assert.equal(javaMajorFromOutput('java version "1.8.0_411"'), 8);
  assert.equal(javaMajorFromOutput('что-то другое'), null);
});

test('требуемая Java берётся из профиля или из версии игры', () => {
  assert.equal(requiredJavaMajor({ javaVersion: { majorVersion: 21 } }), 21);
  assert.equal(requiredJavaMajor({ id: '1.21.4' }), 21);
  assert.equal(requiredJavaMajor({ id: '1.20.6' }), 21);
  assert.equal(requiredJavaMajor({ id: '1.20.1' }), 17);
  assert.equal(requiredJavaMajor({ id: '1.16.5' }), 8);
  assert.equal(requiredJavaMajor({ id: '26.1' }), 21);
  // У дочернего профиля версии может не быть — смотрим на родителя.
  assert.equal(requiredJavaMajor({ id: 'fabric-loader-0.16.9-1.20.1', inheritsFrom: '1.20.1' }), 17);
});

test('отчёт краша и журнал читаются из папки сборки', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-crash-'));
  assert.equal(await latestCrashReport(dir), null);
  assert.equal(await readLogTail(dir), null);

  fs.mkdirSync(path.join(dir, 'crash-reports'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'crash-reports', 'crash-2026-01-01_10.00.00-client.txt'), 'Описание: краш\nMixin apply failed');
  fs.writeFileSync(path.join(dir, 'crash-reports', 'crash-2026-01-02_10.00.00-client.txt'), 'Описание: свежий\nOutOfMemoryError');

  const report = await latestCrashReport(dir);
  assert.equal(report.name, 'crash-2026-01-02_10.00.00-client.txt');
  assert.match(report.text, /OutOfMemoryError/);

  fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'logs', 'latest.log'), 'строка 1\nстрока 2\nCaused by: boom\n');
  const log = await readLogTail(dir);
  assert.match(log.text, /Caused by: boom/);
});

test('код 4294967295 — это -1 от Windows, а не мусорный код', () => {
  const exit = describeExit({ code: 4294967295 });
  assert.equal(exit.code, '-1');
  assert.match(exit.text, /код -1/);
  assert.ok(!/4294967295/.test(exit.text), 'в подсказке не должно быть DWORD-числа');

  // Диагноз при этом считает запуск упавшим и нормализует текст.
  const result = analyzeCrash({ log: '', crash: '', exitCode: 4294967295 });
  assert.equal(result.crashed, true);
  assert.match(result.exit.text, /код -1/);
});

test('авария JVM (fatal error / hs_err) распознаётся отдельным правилом', () => {
  const result = analyzeCrash({
    log: '',
    crash: 'A fatal error has been detected by the Java Runtime Environment\n# C  [libclient.so+0x1234]\nSIGSEGV',
    exitCode: 1
  });
  assert.equal(result.causes[0].code, 'jvm-crash');
  assert.match(result.causes[0].reason, /системном уровне/);
});

test('битые нативные библиотеки не выдаются за падение модов', () => {
  const result = analyzeCrash({
    log: 'java.lang.UnsatisfiedLinkError: no lwjgl in java.library.path',
    exitCode: 1
  });
  assert.equal(result.causes[0].code, 'natives');
});

test('в ванильной сборке причины «из-за мода» убираются, совет без модов', async () => {
  const { Launcher } = require('../electron/core/launcher');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-vanilla-'));
  fs.mkdirSync(path.join(dir, 'mods'));

  const diagnosis = {
    title: 'Конфликт модов (миксины)',
    exit: { code: '-1', text: 'завершилась с ошибкой (код -1)' },
    causes: [
      { code: 'mixin', title: 'Конфликт модов (миксины)', reason: 'Миксины мешают.', fix: 'Отключите мод.' },
      { code: 'unknown', title: 'Причина не распознана', reason: 'Что-то.', fix: 'Отключите моды по половине.' }
    ]
  };
  await Launcher.prototype.dropModCausesIfVanilla(diagnosis, dir);
  assert.equal(diagnosis.causes.length, 1);
  assert.equal(diagnosis.causes[0].code, 'unknown');
  assert.equal(diagnosis.title, 'Причина не распознана');
  assert.ok(!/отключите мод/i.test(diagnosis.causes[0].fix), 'без модов этот совет бесполезен');
  assert.match(diagnosis.causes[0].fix, /драйвер|Java/);

  // А если моды есть — причина остаётся.
  fs.writeFileSync(path.join(dir, 'mods', 'sodium.jar'), 'x');
  const withMods = {
    title: 'Конфликт модов (миксины)',
    exit: { code: '1', text: 'код 1' },
    causes: [{ code: 'mixin', title: 'Конфликт модов (миксины)', reason: 'Миксины мешают.', fix: 'Отключите мод.' }]
  };
  await Launcher.prototype.dropModCausesIfVanilla(withMods, dir);
  assert.equal(withMods.causes[0].code, 'mixin');
});
