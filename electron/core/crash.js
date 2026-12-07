'use strict';

/**
 * Диагностика падений игры.
 *
 * Лаунчер не может «починить» чужой мод, но обязан объяснить, что случилось:
 * вместо «игра закрылась» пользователь видит причину (Java, ОЗУ, нехватка
 * зависимости, конфликт миксинов) и конкретное действие. Источники — вывод
 * Java, `logs/latest.log` и `crash-reports/*.txt` в папке сборки.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const { fileExists } = require('./util');
const { componentJavaMajor } = require('./versions');

/** Сколько читать из файлов: отчёт краша бывает на мегабайт. */
const MAX_READ = 400 * 1024;
const EXCERPT_LINES = 18;

/**
 * Правила разбора. Порядок важен: первое совпадение становится главной
 * причиной, остальные — «возможные».
 */
const RULES = [
  {
    code: 'java-version',
    test: /UnsupportedClassVersionError|has been compiled by a more recent version of the Java Runtime|class file version (\d+\.\d+)|requires Java (\d+)/i,
    title: 'Не та версия Java',
    reason: 'Игра собрана под другую версию Java, чем та, которой её запустили: Java не может загрузить классы игры.',
    fix: 'Откройте «Настройки сборки», выберите Java нужной версии (для 1.20.5+ — 21, для 1.17–1.20.4 — 17, для старых — 8) или нажмите «Авто», чтобы лаунчер скачал её сам.'
  },
  {
    code: 'java-missing',
    test: /Error: could not open .*jvm\.cfg|no such file.*java|java: command not found|The system cannot find the file specified/i,
    title: 'Java не найдена',
    reason: 'Лаунчер не смог запустить указанную Java — файл отсутствует или путь неверный.',
    fix: 'В настройках сборки нажмите «Авто»: лаунчер скачает и проверит Java сам.'
  },
  {
    code: 'jvm-crash',
    test: /A fatal error has been detected by the Java Runtime Environment|Internal Error \(ERROR_|hs_err_pid\d*|EXCEPTION_ACCESS_VIOLATION|The JVM process has crashed/i,
    title: 'Java аварийно упала',
    reason: 'JVM упала на системном уровне — это сбой драйвера, памяти или нативной библиотеки, а не обычная ошибка игры.',
    fix: 'В отчёте выше будет блок «A fatal error» и файл hs_err_pid….log. Обновите драйвер видеокарты и Java; если падение повторяется при одном и том же действии — переустановите сборку.'
  },
  {
    code: 'out-of-memory',
    test: /java\.lang\.OutOfMemoryError|Java heap space|GC overhead limit exceeded/i,
    title: 'Не хватает оперативной памяти',
    reason: 'Игра упёрлась в лимит ОЗУ. Обычно так бывает на 4 ГБ с модами и ресурспаками.',
    fix: 'В настройках сборки поднимите максимум ОЗУ (6–8 ГБ для модовых сборок), но не больше половины памяти компьютера.'
  },
  {
    code: 'mod-dependency',
    test: /Missing or unsupported mandatory dependencies|requires .* which is missing|Incompatible mods found|Incompatible mod set|Missing dependency|requires any version of|Which is missing/i,
    title: 'Не хватает зависимости мода',
    reason: 'Один из модов требует другой мод (или его версию), которого в сборке нет.',
    fix: 'Откройте «Сборка → Моды»: в сообщении ниже указано, что именно нужно. Установите недостающий мод той же версии игры и загрузчика или отключите требующий его мод.'
  },
  {
    code: 'mod-version',
    test: /requires version (.+) of (minecraft|forge|fabric|neoforge)|Mod .* requires .*? but only .* is present|wrong version of Minecraft/i,
    title: 'Мод не подходит по версии',
    reason: 'Мод собран под другую версию Minecraft или загрузчика.',
    fix: 'В разделе «Сборка» отключите мод и поставьте версию под вашу игру — Modrinth отфильтрует подходящие автоматически.'
  },
  {
    code: 'mixin',
    test: /Mixin apply failed|MixinTransformerError|Critical injection failure|mixin.*(failed|error)|InvalidInjectionException|Shadow field .* was not located/i,
    title: 'Конфликт модов (миксины)',
    reason: 'Моды меняют один и тот же код игры и мешают друг другу — падение на этапе загрузки миксинов.',
    fix: 'Отключайте моды по половине (Сборка → Моды) и запускайте заново: так найдётся виновник. Чаще всего конфликтуют OptiFine с Sodium/Iris и две версии одной библиотеки.'
  },
  {
    code: 'duplicate-mod',
    test: /Duplicate mods|two mods? with the same id|found duplicate/i,
    title: 'Два одинаковых мода',
    reason: 'В папке модов лежат две версии одного и того же мода.',
    fix: 'В разделе «Сборка» удалите старую версию мода — оставьте одну.'
  },
  {
    code: 'gl',
    test: /Pixel format not accelerated|Failed to create window|GLFW error|OpenGL .* not supported|LWJGL Exception|Driver does not support|Unable to initialize GLFW/i,
    title: 'Проблема с видеодрайвером',
    reason: 'Игра не смогла создать окно или OpenGL-контекст.',
    fix: 'Обновите драйвер видеокарты. На ноутбуках с двумя видеокартами запустите игру на дискретной. Если стоит шейдерный пак — попробуйте без него.'
  },
  {
    code: 'natives',
    test: /UnsatisfiedLinkError|no lwjgl in java\.library\.path|Failed to load the shared library|Unable to load library|error while loading shared libraries/i,
    title: 'Не запускаются нативные библиотеки',
    reason: 'Java не нашла файлы .dll/.so из папки natives: они не скачались или повреждены.',
    fix: 'Запустите игру ещё раз — лаунчер докачает библиотеки. Если повторяется, откройте «Папка лаунчера» в настройках и удалите папку cache/natives, затем запустите сборку заново.'
  },
  {
    code: 'loader-missing',
    test: /Could not find or load main class|ClassNotFoundException: (net\.minecraft|net\.fabricmc|cpw\.mods|net\.neoforged)|NoClassDefFoundError: (net\/minecraft|net\/fabricmc|cpw\/mods)|unable to locate the game/i,
    title: 'Загрузчик установлен не полностью',
    reason: 'Java не нашла главный класс игры или загрузчика: часть библиотек не скачалась либо профиль версии повреждён.',
    fix: 'Откройте «Настройки сборки» → «Переустановить загрузчик» и запустите игру снова.'
  },
  {
    code: 'auth',
    test: /Invalid session|Failed to verify username|Authentication servers are down|authlib-injector|Invalid token|403 Forbidden.*session/i,
    title: 'Сессия аккаунта недействительна',
    reason: 'Сервер авторизации отклонил токен — истёк срок или аккаунт вышел на другом устройстве.',
    fix: 'Нажмите на аккаунт в боковой панели и войдите заново.'
  },
  {
    code: 'assets',
    test: /Failed to download|Unable to load assets|File .*\.json not found|IllegalStateException: Missing/i,
    title: 'Не хватает файлов игры',
    reason: 'Часть библиотек или ассетов не докачалась (обрыв связи или зеркало отдало ошибку).',
    fix: 'Запустите игру ещё раз — лаунчер докачает недостающее. Если повторяется, проверьте интернет или VPN.'
  },
  {
    code: 'forge-processor',
    test: /Failed to run processor|Could not run Forge processor|installer.*exit code|BootstrapLauncher.*not found/i,
    title: 'Forge не доустановился',
    reason: 'Процессоры Forge не отработали до конца: профиль версии остался неполным.',
    fix: 'Откройте «Настройки сборки» → «Переустановить загрузчик». Если не помогает, создайте сборку заново на той же версии Forge.'
  },
  {
    code: 'mod-crash',
    test: /Exception in thread "main"|java\.lang\.(NoSuchMethodError|NoClassDefFoundError|ClassCastException|IllegalAccessError)|Exception caught in (render|tick)|Caused by:/i,
    title: 'Падение из-за мода',
    reason: 'Игра упала с ошибкой Java во время загрузки модов.',
    fix: 'Посмотрите строки после «Caused by» в отчёте ниже — там имя мода. Отключите его в разделе «Сборка» и проверьте запуск.'
  }
];

/** Человеческое описание кода выхода процесса. */
function describeExit({ code, signal } = {}) {
  if (signal) return { code: String(signal), text: `процесс завершён сигналом ${signal}` };
  // Windows отдаёт коды как беззнаковые DWORD: -1 приходит как 4294967295.
  let normalized = Number(code);
  if (Number.isFinite(normalized) && normalized > 0x7fffffff) normalized -= 0x100000000;
  if (normalized === 0) return { code: '0', text: 'игра закрылась нормально' };
  if (normalized === 1) return { code: '1', text: 'Java завершилась с ошибкой (код 1)' };
  if (normalized === -1) {
    return { code: '-1', text: 'завершилась с ошибкой (код -1) — точная причина в отчёте ниже' };
  }
  if (normalized === -1073741819 || code === 3221225477) {
    return { code: String(normalized), text: 'аварийное завершение (0xC0000005): чаще всего драйвер видеокарты или конфликт модов' };
  }
  if (normalized === -1073740791 || code === 3221226505) {
    return { code: String(normalized), text: 'критическая ошибка Java (0xC0000409): обычно из-за модов или нехватки ОЗУ' };
  }
  if (normalized === 134 || normalized === 139) {
    return { code: String(normalized), text: 'аварийное завершение Java (SIGABRT/SIGSEGV)' };
  }
  return { code: String(normalized), text: `код завершения ${normalized}` };
}

/** Строки вокруг первого совпадения — чтобы в интерфейсе был контекст. */
function excerptAround(text, pattern, lines = EXCERPT_LINES) {
  const all = String(text || '').split(/\r?\n/);
  if (!all.length) return '';
  let index = -1;
  if (pattern) {
    index = all.findIndex((line) => pattern.test(line));
  }
  if (index < 0) return all.slice(-lines).join('\n');
  const from = Math.max(0, index - Math.floor(lines / 2));
  return all.slice(from, from + lines).join('\n');
}

/**
 * Разбирает вывод игры и отчёт краша.
 * @param {{log?:string, crash?:string, exitCode?:number, signal?:string}} input
 * @returns {{crashed:boolean, title:string, causes:Array<{code:string,title:string,reason:string,fix:string}>, excerpt:string, exit:object}}
 */
function analyzeCrash({ log = '', crash = '', exitCode = null, signal = null } = {}) {
  const text = `${crash}\n${log}`;
  const exit = describeExit({ code: exitCode, signal });
  const causes = [];

  for (const rule of RULES) {
    const match = rule.test.exec(text);
    if (!match) continue;
    causes.push({
      code: rule.code,
      title: rule.title,
      reason: rule.reason,
      fix: rule.fix,
      match: String(match[0]).slice(0, 200)
    });
    if (causes.length >= 3) break;
  }

  const crashed = Boolean(causes.length) || (exitCode !== null && exitCode !== 0) || Boolean(signal);
  const excerpt = causes.length
    ? excerptAround(text, RULES.find((r) => r.code === causes[0].code).test)
    : text
      ? excerptAround(text, null)
      : '';

  if (!causes.length) {
    if (!crashed) {
      return { crashed: false, title: 'Игра закрыта', causes: [], excerpt, exit };
    }
    causes.push({
      code: 'unknown',
      title: 'Игра закрылась с ошибкой',
      reason: `Причина не распознана автоматически: ${exit.text}.`,
      fix: 'Откройте отчёт краша или журнал ниже и найдите строку после «Caused by». Если там имя мода — отключите его.'
    });
  }

  return { crashed, title: causes[0].title, causes, excerpt, exit };
}

/** Последний отчёт краша в папке сборки (null, если игра не падала). */
async function latestCrashReport(gameDir) {
  const dir = path.join(gameDir, 'crash-reports');
  const entries = await fsp.readdir(dir).catch(() => []);
  const reports = entries.filter((name) => name.endsWith('.txt')).sort();
  if (!reports.length) return null;

  const name = reports[reports.length - 1];
  const file = path.join(dir, name);
  const stat = await fsp.stat(file).catch(() => null);
  const text = await readHead(file, MAX_READ);
  return { name, path: file, mtime: stat ? stat.mtimeMs : 0, text };
}

/** Хвост `logs/latest.log`: там видно, на чём именно остановилась игра. */
async function readLogTail(gameDir, { lines = 250 } = {}) {
  const file = path.join(gameDir, 'logs', 'latest.log');
  if (!(await fileExists(file))) return null;
  const text = await readHead(file, MAX_READ, { fromEnd: true });
  const all = text.split(/\r?\n/).filter((line) => line.trim());
  return { path: file, text: all.slice(-lines).join('\n') };
}

async function readHead(file, limit, { fromEnd = false } = {}) {
  const handle = await fsp.open(file, 'r').catch(() => null);
  if (!handle) return '';
  try {
    const stat = await handle.stat();
    const size = Math.min(stat.size, limit);
    const position = fromEnd ? Math.max(0, stat.size - size) : 0;
    const buffer = Buffer.alloc(size);
    await handle.read(buffer, 0, size, position);
    return buffer.toString('utf8');
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * Мажорная версия Java по строке вида «1.8.0_411», «21.0.5», «17».
 * Без этого Java 8 не находится: её версия начинается с «1.8», а не с «8».
 */
function parseJavaMajor(version) {
  const raw = String(version || '').trim();
  if (!raw) return null;
  const modern = raw.match(/^(\d+)(?:[.+-]|$)/);
  if (modern) {
    const major = parseInt(modern[1], 10);
    if (major === 1) {
      const legacy = raw.match(/^1\.(\d+)/);
      return legacy ? parseInt(legacy[1], 10) : null;
    }
    if (major >= 5) return major;
  }
  const legacy = raw.match(/^1\.(\d+)/);
  return legacy ? parseInt(legacy[1], 10) : null;
}

/** Мажор из вывода `java -version`: `java version "21.0.5" 2024-10-15`. */
function javaMajorFromOutput(output) {
  const text = String(output || '');
  const quoted = text.match(/version\s+"([^"]+)"/i);
  if (quoted) return parseJavaMajor(quoted[1]);
  const bare = text.match(/openjdk\s+(\d+[^\s]*)/i);
  if (bare) return parseJavaMajor(bare[1]);
  return null;
}

/**
 * Сколько Java нужно версии игры. В профиле есть javaVersion.majorVersion,
 * но у старых версий его нет — тогда опираемся на компонент и номер версии игры.
 */
function requiredJavaMajor(profile) {
  const fromProfile = profile && profile.javaVersion && profile.javaVersion.majorVersion;
  if (fromProfile) return parseInt(fromProfile, 10) || null;

  const component = profile && profile.javaVersion && profile.javaVersion.component;
  const fromComponent = componentJavaMajor(component);
  if (fromComponent) return fromComponent;

  const id = String((profile && profile.inheritsFrom) || (profile && profile.id) || '');
  const mc = id.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!mc) return null;
  const [, major, minor, patch = '0'] = mc.map((v) => (v === undefined ? v : v));
  const x = parseInt(major, 10);
  const y = parseInt(minor, 10);
  const z = parseInt(patch, 10);
  if (x > 1) return 21; // схема версий 25.x/26.x
  if (y >= 20 && (y > 20 || z >= 5)) return 21;
  if (y >= 18) return 17;
  if (y >= 17) return 16;
  return 8;
}

module.exports = {
  RULES,
  EXCERPT_LINES,
  analyzeCrash,
  describeExit,
  excerptAround,
  latestCrashReport,
  readLogTail,
  parseJavaMajor,
  javaMajorFromOutput,
  componentJavaMajor,
  requiredJavaMajor,
  MAX_READ
};
