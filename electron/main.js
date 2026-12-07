'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');

const { AuthManager } = require('./core/auth');
const { Versions } = require('./core/versions');
const { Loaders } = require('./core/loaders');
const { Launcher } = require('./core/launcher');
const { Mods } = require('./core/mods');
const { Instances } = require('./core/instances');
const { Settings } = require('./core/settings');
const { download, readJson, fileExists } = require('./core/util');
const { ICON_PRESETS, ICON_MAX_BYTES, iconDataUrl } = require('./core/instances');
const { latestCrashReport } = require('./core/crash');

const isDev = process.argv.includes('--dev') || !app.isPackaged;
let mainWindow = null;

// ---------- Пути ----------
const rootDir = app.getPath('userData');
const dirs = {
  root: rootDir,
  data: rootDir,
  cache: path.join(rootDir, 'cache'),
  libraries: path.join(rootDir, 'libraries'),
  assets: path.join(rootDir, 'assets'),
  instances: path.join(rootDir, 'instances'),
  logs: path.join(rootDir, 'logs')
};
for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });

const settings = new Settings({ dataDir: dirs.data });
const auth = new AuthManager({ dataDir: dirs.data });
const versions = new Versions({ cacheDir: dirs.cache });
const loaders = new Loaders({ cacheDir: dirs.cache, librariesDir: dirs.libraries });
const instances = new Instances({ dataDir: dirs.data, rootDir: dirs.instances });
const mods = new Mods({ dataDir: dirs.data });
const launcher = new Launcher({ dirs });

// ---------- Окно ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#0b0d10',
    title: 'ProtoPrismMC',
    icon: path.join(__dirname, '../assets/icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });

  win.loadFile(path.join(__dirname, '../src/index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  if (isDev) win.webContents.openDevTools({ mode: 'detach' });
  return win;
}

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  mainWindow = createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

function emit(type, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('launcher-event', { type, data });
  }
}

// Обёртка: все IPC-ответы в одном формате { ok, data | error }
function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, payload) => {
    try {
      const data = await fn(payload);
      return { ok: true, data };
    } catch (err) {
      console.error(`[${channel}]`, err);
      return {
        ok: false,
        error: err.message || String(err),
        requires2fa: Boolean(err.requires2fa)
      };
    }
  });
}

// ---------- Версии ----------
handle('versions:list', async (opts) => {
  const list = await versions.list();
  const showSnapshots = (await settings.get()).showSnapshots;
  const filtered = showSnapshots ? list : list.filter((v) => v.type === 'release');
  return { versions: filtered, latest: Versions.latestRelease(list), snapshotsVisible: showSnapshots };
});

handle('versions:loaders', async (mcVersion) => loaders.availableFor(mcVersion));

handle('versions:installed', async () => {
  const index = await instances.loadIndex();
  return index.instances.map((i) => ({ id: i.id, version: i.version, loader: i.loader }));
});

// ---------- Аккаунты ----------
handle('auth:providers', async () => AuthManager.getProviders());
handle('auth:list', async () => auth.list());
handle('auth:login', async (creds) => {
  const account = await auth.login(creds);
  return { account: { ...account, accessToken: undefined } };
});
handle('auth:logout', async (id) => auth.logout(id));
handle('auth:setActive', async (id) => {
  const account = await auth.setActive(id);
  return { account: { ...account, accessToken: undefined } };
});

// Скин с Ely.by (берём skin system Ely.by)
handle('auth:skin', async (uuid) => {
  try {
    const res = await fetch(`https://skinsystem.ely.by/textures/${encodeURIComponent(uuid)}`, {
      headers: { 'User-Agent': `ProtoPrismMC/${app.getVersion()}` }
    });
    if (res.status === 204 || !res.ok) return { skin: null };
    const data = await res.json();
    return {
      skin: data.SKIN && data.SKIN.url ? data.SKIN.url : null,
      cape: data.CAPE && data.CAPE.url ? data.CAPE.url : null
    };
  } catch {
    return { skin: null };
  }
});

// ---------- Инстансы ----------
handle('instances:list', async () => instances.list());
handle('instances:create', async (data) => instances.create(data || {}));
handle('instances:update', async ({ id, patch }) => instances.update(id, patch || {}));
handle('instances:remove', async ({ id, opts }) => instances.remove(id, opts || {}));
handle('instances:duplicate', async ({ id, name }) => instances.duplicate(id, name));
// Иконка сборки: пресет из набора Prism-подобных или своя картинка.
// Картинку читаем здесь, чтобы рендерер не получал доступ к файловой системе.
handle('instances:icons', async () => ({
  presets: ICON_PRESETS,
  data: Object.fromEntries(ICON_PRESETS.map((name) => [name, iconDataUrl(name)]))
}));
handle('instances:setIcon', async ({ id, preset }) => instances.setIcon(id, { preset }));
handle('instances:pickIcon', async (id) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Картинки', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }]
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const file = result.filePaths[0];
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat) throw new Error('Файл не найден');
  if (stat.size > ICON_MAX_BYTES) throw new Error('Иконка больше 512 КБ — выберите картинку поменьше');
  const buffer = await fsp.readFile(file);
  return instances.setIcon(id, { data: buffer.toString('base64') });
});
handle('instances:iconData', async (id) => {
  const file = await instances.iconFile(id);
  if (!file) return { dataUrl: null };
  const buffer = await fsp.readFile(file).catch(() => null);
  if (!buffer) return { dataUrl: null };
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  return { dataUrl: `data:${mime};base64,${buffer.toString('base64')}` };
});
handle('instances:openFolder', async (id) => {
  const dir = instances.gameDir(id);
  await shell.openPath(dir);
  return { path: dir };
});

// Установка загрузчика для существующего инстанса.
// Ограничение по времени: даже зависший DNS не должен держать окно вечно.
const LOADER_TIMEOUT_MS = 45000;

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

handle('instances:installLoader', async (id) => {
  const instance = await instances.get(id);
  if (!instance) throw new Error('Инстанс не найден');
  if (!instance.loader || instance.loader === 'vanilla') {
    await instances.update(id, { loaderInstalled: true });
    return { id: instance.version, loader: 'vanilla', skipped: true };
  }

  emit('progress', { phase: 'loader', message: `Установка ${instance.loader}…`, loader: instance.loader });

  const label = instance.loader === 'forge' ? 'Forge' : instance.loader === 'neoforge' ? 'NeoForge' : 'Fabric';
  try {
    const result = await withTimeout(
      loaders.install({
        mcVersion: instance.version,
        loader: instance.loader,
        loaderVersion: instance.loaderVersion || undefined
      }),
      LOADER_TIMEOUT_MS,
      `Не удалось установить ${label}: сервер не ответил за ${LOADER_TIMEOUT_MS / 1000} с. ` +
        'Проверьте интернет или включите VPN, затем нажмите «Повторить».'
    );
    await instances.update(id, {
      loaderVersion: result.loaderVersion || instance.loaderVersion,
      loaderInstalled: true
    });
    emit('progress', { phase: 'loader-done', loader: instance.loader });
    return result;
  } catch (err) {
    throw new Error(err.message || `Не удалось установить ${label}`);
  }
});

// ---------- Моды, ресурспаки и шейдеры ----------
// Один и тот же набор обработчиков обслуживает три раздела: тип проекта
// ('mod' | 'resourcepack' | 'shader') определяет папку и фильтры поиска.
const CONTENT_KINDS = {
  mod: { dir: (id) => instances.modsDir(id), label: 'мода' },
  resourcepack: {
    dir: (id) => path.join(instances.gameDir(id), 'resourcepacks'),
    label: 'ресурспака'
  },
  shader: {
    dir: (id) => path.join(instances.gameDir(id), 'shaderpacks'),
    label: 'шейдера'
  }
};

function kindOf(value) {
  return CONTENT_KINDS[value] ? value : 'mod';
}

handle('mods:search', async (params) => {
  const kind = kindOf(params && params.type);
  return mods.searchModrinth({ ...(params || {}), type: kind });
});
handle('mods:curseforge', async (params) => {
  const kind = kindOf(params && params.type);
  return mods.searchCurseForge({ ...(params || {}), type: kind });
});
handle('mods:setKey', async (key) => {
  await mods.setCurseForgeKey(key);
  await settings.set({ curseforgeApiKey: key });
  return { ok: true };
});

handle('mods:install', async ({ instanceId, projectId, source, type }) => {
  const instance = await instances.get(instanceId);
  if (!instance) throw new Error('Сборка не найдена');
  const kind = kindOf(type);
  const target = CONTENT_KINDS[kind].dir(instanceId);
  if (source === 'curseforge') {
    return mods.installCurseForge(projectId, {
      modsDir: target,
      version: instance.version,
      onProgress: (p) => emit('progress', { phase: 'content', kind, ...p })
    });
  }
  return mods.installModrinth(projectId, {
    modsDir: target,
    type: kind,
    version: instance.version,
    loader: instance.loader === 'vanilla' ? undefined : instance.loader,
    onProgress: (p) => emit('progress', { phase: 'content', kind, ...p })
  });
});
handle('mods:installCurseForge', async (params) => {
  const instance = await instances.get(params.instanceId);
  if (!instance) throw new Error('Сборка не найдена');
  return mods.installCurseForge(params.projectId, {
    modsDir: CONTENT_KINDS[kindOf(params.type)].dir(params.instanceId),
    version: instance.version
  });
});
handle('mods:installed', async (instanceId, type) =>
  mods.list(CONTENT_KINDS[kindOf(type)].dir(instanceId))
);
handle('mods:remove', async ({ instanceId, name, type }) =>
  mods.remove(CONTENT_KINDS[kindOf(type)].dir(instanceId), name)
);
handle('mods:toggle', async ({ instanceId, name, type }) =>
  mods.toggle(CONTENT_KINDS[kindOf(type)].dir(instanceId), name)
);

// Добавление своего файла в папку раздела (копия из выбранного на диске).
handle('mods:addFile', async ({ instanceId, name, type, data }) => {
  const kind = kindOf(type);
  const dir = CONTENT_KINDS[kind].dir(instanceId);
  const safe = path.basename(String(name || ''));
  if (!safe) throw new Error('Некорректное имя файла');
  // Иначе файл ляжет в папку, но не появится в списке (там фильтр .jar/.zip)
  // и удалить его будет неоткуда.
  const needed = kind === 'mod' ? '.jar' : '.zip';
  if (!safe.toLowerCase().endsWith(needed)) {
    throw new Error(`Для этого раздела нужен файл ${needed}: ${safe}`);
  }
  const buffer = Buffer.from(data || []);
  if (!buffer.length) throw new Error('Файл пустой');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, safe), buffer);
  return { ok: true, name: safe };
});

// ---------- Настройки ----------
handle('settings:get', async () => settings.get());
handle('settings:set', async (patch) => settings.set(patch || {}));

// ---------- Приложение ----------
handle('app:info', async () => ({
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  rootDir,
  dirs,
  electron: process.versions.electron,
  node: process.versions.node,
  totalMemoryGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
  freeMemoryGb: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
  cpu: os.cpus()[0] ? os.cpus()[0].model : '',
  cores: os.cpus().length
}));
handle('app:openPath', async (target) => {
  const resolved = path.resolve(String(target));
  const allowed = Object.values(dirs).map((dir) => path.resolve(dir));
  const inside = allowed.some((dir) => resolved === dir || resolved.startsWith(dir + path.sep));
  if (!inside) throw new Error('Путь вне каталога лаунчера');
  const error = await shell.openPath(resolved);
  if (error) throw new Error(error);
  return { ok: true };
});
handle('app:selectFolder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  return { path: result.canceled ? null : result.filePaths[0] };
});
// Открыть отчёт краша / журнал последней игры в системном просмотрщике.
handle('app:openLog', async (kind) => {
  const dir = lastGameDir;
  if (!dir) throw new Error('Игра ещё не запускалась');
  if (kind === 'folder') {
    const error = await shell.openPath(path.join(dir, 'crash-reports'));
    if (error) await shell.openPath(dir);
    return { ok: true };
  }
  if (kind === 'report') {
    const report = await latestCrashReport(dir).catch(() => null);
    if (!report) throw new Error('Отчёт краша не найден');
    const error = await shell.openPath(report.path);
    if (error) throw new Error(error);
    return { ok: true, path: report.path };
  }
  const log = path.join(dir, 'logs', 'latest.log');
  if (!(await fileExists(log))) throw new Error('Журнал игры не найден');
  const error = await shell.openPath(log);
  if (error) throw new Error(error);
  return { ok: true, path: log };
});
handle('app:selectJava', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : []
  });
  return { path: result.canceled ? null : result.filePaths[0] };
});
handle('app:openExternal', async (url) => {
  if (!/^https?:\/\//.test(String(url))) throw new Error('Разрешены только http(s) ссылки');
  await shell.openExternal(url);
  return { ok: true };
});

// ---------- Запуск игры ----------
let gameStartedAt = null;
// Папка последнего запуска: из неё берём crash-reports и latest.log.
let lastGameDir = null;

async function buildLaunchContext(payload) {
  const { instanceId } = payload || {};
  const instance = await instances.get(instanceId);
  if (!instance) throw new Error('Сначала выберите или создайте сборку');
  const account = await auth.ensureValid(payload.accountId || undefined);
  const config = await settings.get();

  // Для Forge/NeoForge нужен инсталлятор + процессоры.
  let versionRef = instance.version;
  if (instance.loader && instance.loader !== 'vanilla') {
    const installed = await instances.get(instanceId);
    let profileId = installed.loaderInstalled && installed.loaderVersion
      ? (installed.loader === 'forge'
        ? `${installed.version}-${installed.loaderVersion}-forge`
        : installed.loader === 'neoforge'
          ? `neoforge-${installed.loaderVersion}`
          : `fabric-loader-${installed.loaderVersion}-${installed.version}`)
      : null;
    if (!profileId) {
      const result = await loaders.install({
        mcVersion: installed.version,
        loader: installed.loader,
        loaderVersion: installed.loaderVersion || undefined
      });
      await instances.update(instanceId, { loaderInstalled: true, loaderVersion: result.loaderVersion });
      profileId = result.id;
    }
    versionRef = profileId;
  }

  return { instance, account, config, versionRef, instanceId };
}

handle('launch:prepare', async (payload) => {
  const { instance, account, config, versionRef } = await buildLaunchContext(payload);
  const prepared = await launcher.prepare({
    versionRef,
    instance: {
      gameDir: instances.gameDir(instance.id),
      memory: instance.memory
    },
    account,
    settings: config,
    onProgress: (p) => emit('progress', { phase: 'prepare', ...p })
  });
  return {
    command: prepared.command,
    args: prepared.args,
    cwd: prepared.cwd,
    mainClass: prepared.profile.mainClass,
    classpathCount: prepared.classpath.length,
    java: prepared.command,
    version: prepared.profile.id
  };
});

handle('launch:play', async (payload) => {
  try {
    return await startGame(payload);
  } catch (err) {
    emit('game-state', { state: 'stopped', error: err.message });
    throw err;
  }
});

async function startGame(payload) {
  const { instance, account, config, versionRef, instanceId } = await buildLaunchContext(payload);
  if (launcher.running) throw new Error('Игра уже запущена');

  lastGameDir = instances.gameDir(instance.id);
  emit('game-state', { state: 'preparing' });
  gameStartedAt = Date.now();

  // Forge/NeoForge: процессоры должны отработать до запуска.
  const profile = await launcher.resolveProfile(versionRef);
  if (profile._forge && profile._forge.processors && profile._forge.processors.length) {
    const javaPath = config.javaPath || await launcher.downloads.ensureJava(
      String((profile.javaVersion && profile.javaVersion.majorVersion) || 8),
      { runtimeDir: path.join(dirs.cache, 'java'), onProgress: (p) => emit('progress', { phase: 'java', ...p }) }
    );
    const clientJar = launcher.downloads.clientJarPath(profile.id);
    try {
      await loaders.runForgeProcessors({
        profile,
        javaPath,
        clientJar,
        spawn: (cmd, args, opts) => new Promise((resolve, reject) => {
          const child = require('child_process').spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
          child.stdout.on('data', (d) => emit('game-log', { line: d.toString() }));
          child.stderr.on('data', (d) => emit('game-log', { line: d.toString() }));
          child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Процессор Forge завершился с кодом ${code}`))));
          child.on('error', reject);
        }),
        onProgress: (p) => emit('progress', { phase: p.phase, ...p })
      });
    } catch (err) {
      throw new Error(`Не удалось подготовить Forge: ${err.message}`);
    }
  }

  let pid = null;
  const result = await launcher.launch({
    versionRef,
    instance: { gameDir: instances.gameDir(instance.id), memory: instance.memory },
    account,
    settings: config,
    onProgress: (p) => emit('progress', { phase: 'prepare', ...p }),
    dryRun: Boolean(payload && payload.dryRun),
    onLog: (line) => emit('game-log', { line }),
    onStarted: () => emit('game-state', { state: 'running', pid }),
    onCrash: (diagnosis) => emit('game-crash', { instanceId, ...diagnosis }),
    onExit: async ({ code, error, diagnosis }) => {
      const minutes = gameStartedAt ? Math.round((Date.now() - gameStartedAt) / 60000) : 0;
      gameStartedAt = null;
      await instances.markPlayed(instanceId, minutes).catch(() => {});
      emit('game-state', {
        state: 'stopped',
        code,
        error: error ? error.message : null,
        diagnosis: diagnosis || null
      });
      if (config.closeLauncherOnPlay) {
        // закрываем лаунчер только после выхода из игры
        app.quit();
      }
    }
  });

  pid = result.pid;
  emit('game-state', { state: 'launching', pid });
  return { pid, version: profile.id };
}

handle('launch:kill', async () => ({ killed: launcher.kill() }));
handle('launch:status', async () => ({ running: launcher.running, pid: launcher.process ? launcher.process.pid : null }));
