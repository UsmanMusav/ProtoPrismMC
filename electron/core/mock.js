'use strict';

/**
 * Демо-бэкенд для предпросмотра интерфейса в браузере (npm run preview).
 * Реализует тот же контракт, что и electron/preload.js, но без реального
 * скачивания файлов и запуска игры.
 */

const VERSIONS = [
  '1.21.5', '1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2', '1.8.9', '1.7.10'
];

const INSTANCE_NAMES = ['Ванильная 1.21.5', 'Create 1.20.1', 'Sodium+ 1.21.4', 'Старый 1.12.2'];

const MOD_CATALOG = [
  { id: 'sodium', name: 'Sodium', description: 'Современный рендеринг с огромным приростом FPS для Fabric.', loaders: ['fabric'], downloads: 84230000, categories: ['optimization'], icon: '' },
  { id: 'iris', name: 'Iris Shaders', description: 'Шейдеры с поддержкой Sodium, совместим с OptiFine-паками.', loaders: ['fabric'], downloads: 28100000, icon: '' },
  { id: 'jei', name: 'Just Enough Items (JEI)', description: 'Просмотр всех предметов и рецептов крафта.', loaders: ['fabric', 'forge', 'neoforge'], downloads: 401000000, icon: '' },
  { id: 'create', name: 'Create', description: 'Механика, шестерни, поезда и автоматизация в Minecraft.', loaders: ['fabric', 'forge'], downloads: 76400000, icon: '' },
  { id: 'fabric-api', name: 'Fabric API', description: 'Обязательная библиотека для большинства модов на Fabric.', loaders: ['fabric'], downloads: 213000000, icon: '' },
  { id: 'appleskin', name: 'AppleSkin', description: 'Показывает насыщение и восстановление еды.', loaders: ['fabric', 'forge'], downloads: 152000000, icon: '' }
];

const PACK_CATALOG = [
  { id: 'fresh-animations', name: 'Fresh Animations', description: 'Плавные анимации мобов: движения, атаки, эмоции.', downloads: 12400000, categories: ['realistic'], icon: '' },
  { id: 'faithful', name: 'Faithful 32x', description: 'Классические текстуры в двойном разрешении без потери стиля.', downloads: 9800000, categories: ['64x'], icon: '' },
  { id: 'bare-bones', name: 'Bare Bones', description: 'Минималистичный стиль с чистыми текстурами и светом.', downloads: 5400000, categories: ['16x'], icon: '' }
];

const SHADER_CATALOG = [
  { id: 'complementary', name: 'Complementary Shaders', description: 'Мягкий свет, тени и вода — хороший баланс красоты и FPS.', downloads: 21400000, categories: ['high'], icon: '' },
  { id: 'bsl', name: 'BSL Shaders', description: 'Насыщенные цвета и объёмный свет, проверенный годами набор.', downloads: 15600000, categories: ['high'], icon: '' },
  { id: 'solas', name: 'Solas Shader', description: 'Лёгкие шейдеры для слабых видеокарт и ноутбуков.', downloads: 4300000, categories: ['low'], icon: '' }
];

// Пресеты иконок повторяют electron/core/instances.js — демо должно выглядеть так же.
const ICON_SVG = {
  grass: '<rect width="24" height="24" rx="5" fill="#3b2f22"/><path d="M0 12h24v6H0z" fill="#5b4630"/><path d="M3 9l3-5 3 5 3-4 3 4 3-5 3 5z" fill="#3f9d63"/>',
  pickaxe: '<rect width="24" height="24" rx="5" fill="#1f2a33"/><path d="M6 19l7-7" stroke="#c9d2d9" stroke-width="2.4" stroke-linecap="round"/><path d="M11 7c4-3 8-2 10 1-3-1-6 0-8 2z" fill="#8fa0ad"/>',
  creeper: '<rect width="24" height="24" rx="5" fill="#1d3325"/><rect x="5" y="6" width="5" height="5" fill="#111"/><rect x="14" y="6" width="5" height="5" fill="#111"/><rect x="9" y="12" width="6" height="8" fill="#111"/>',
  sword: '<rect width="24" height="24" rx="5" fill="#22262e"/><path d="M17 5l2 2-8 8-2-2z" fill="#dfe6ec"/><path d="M6 18l3-3 1 1-3 3z" fill="#3f9d63"/>',
  chest: '<rect width="24" height="24" rx="5" fill="#231a12"/><rect x="4" y="8" width="16" height="10" rx="1.5" fill="#7a5230"/><rect x="4" y="8" width="16" height="3" fill="#945f38"/><rect x="10.5" y="12" width="3" height="4" rx="0.6" fill="#e2c15a"/>',
  nether: '<rect width="24" height="24" rx="5" fill="#33161a"/><path d="M0 18l8-8 5 5 11-11v20z" fill="#7a2b28"/><circle cx="7" cy="6" r="2" fill="#e07a3a"/>',
  end: '<rect width="24" height="24" rx="5" fill="#241a33"/><circle cx="12" cy="12" r="6" fill="#0f0b16" stroke="#a98bd8" stroke-width="1.6"/><circle cx="12" cy="12" r="2.4" fill="#c9b3f0"/>',
  redstone: '<rect width="24" height="24" rx="5" fill="#2a1a1a"/><rect x="4" y="4" width="7" height="7" fill="#c0392b"/><rect x="13" y="13" width="7" height="7" fill="#c0392b"/><path d="M13 7.5h3.5v5" stroke="#c0392b" stroke-width="1.8" fill="none"/>'
};
const ICON_NAMES = Object.keys(ICON_SVG);
// В браузере нет ни Buffer, ни btoa для кириллицы — кодируем адресом.
function svgUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
function demoIcon(name) {
  if (!ICON_SVG[name]) return null;
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">${ICON_SVG[name]}</svg>`);
}
const customIcons = {};

/**
 * «Своя иконка» в демо — SVG с рамкой и звездой: PNG тут не нужен, а zlib
 * в браузере недоступен (mock.js грузится обычным <script>).
 */
const DEMO_CUSTOM_ICON = svgUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">' +
    '<rect width="24" height="24" rx="5" fill="#2c3038"/>' +
    '<rect x="0.8" y="0.8" width="22.4" height="22.4" rx="4.4" fill="none" stroke="#3f9d63"/>' +
    '<path d="M12 5l2.1 4.6 5 .6-3.7 3.4 1 5-4.4-2.5-4.4 2.5 1-5L4.9 10.2l5-.6z" fill="#3f9d63"/>' +
    '</svg>'
);

function delay(value, ms = 220) {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

const ok = (data) => ({ ok: true, data });

function createMock() {
  const listeners = new Map();
  const emit = (type, data) => {
    for (const handler of listeners.get(type) || []) handler(data);
  };

  const memory = { min: '1G', max: '4G' };
  const settings = {
    language: 'ru',
    memory,
    javaPath: '',
    extraJvmArgs: '',
    showSnapshots: false,
    closeLauncherOnPlay: false,
    curseforgeApiKey: ''
  };

  const accounts = [
    { id: 'elyby:7c2b1e22a1b44de4aa77f1e32e5cb2a1', mode: 'elyby', username: 'ProtoPrism', uuid: '7c2b1e22-a1b4-4de4-aa77-f1e32e5cb2a1', authServer: 'https://authserver.ely.by', active: true, hasToken: true }
  ];

  const instances = [
    { id: 'vanilla-1-21-5', name: 'Ванильная 1.21.5', version: '1.21.5', loader: 'vanilla', loaderVersion: '', icon: 'grass', modsCount: 0, memory: { ...memory }, playTimeMinutes: 0, lastPlayed: Date.now() - 1000 * 60 * 42, createdAt: Date.now() - 1000 * 60 * 60 * 24 * 6 },
    { id: 'create-1-20-1', name: 'Create 1.20.1', version: '1.20.1', loader: 'forge', loaderVersion: '47.4.0', icon: 'pickaxe', modsCount: 3, memory: { ...memory }, playTimeMinutes: 320, lastPlayed: Date.now() - 1000 * 60 * 60 * 20, createdAt: Date.now() - 1000 * 60 * 60 * 24 * 14 },
    { id: 'sodium-1-21-4', name: 'Sodium+', version: '1.21.4', loader: 'fabric', loaderVersion: '0.16.9', icon: 'creeper', modsCount: 5, memory: { min: '2G', max: '6G' }, playTimeMinutes: 62, lastPlayed: Date.now() - 1000 * 60 * 60 * 24 * 3, createdAt: Date.now() - 1000 * 60 * 60 * 24 * 30 }
  ];

  const installed = {
    'create-1-20-1': ['create-1.20.1-0.5.1.f.jar', 'jei-1.20.1-forge-15.20.jar', 'geckolib-1.20.1.jar'],
    'sodium-1-21-4': ['sodium-0.6.9.jar', 'iris-1.8.1.jar', 'fabric-api-0.119.jar', 'appleskin-2.5.1.jar', 'modmenu-11.0.3.jar']
  };

  const errors = {};
  let demoRunning = false;
  let demoCrashedOnce = false;

  const DEMO_DIAGNOSIS = {
    crashed: true,
    level: 'crash',
    title: 'Конфликт модов (миксины)',
    exit: { code: '1', text: 'Java завершилась с ошибкой (код 1)' },
    causes: [
      {
        code: 'mixin',
        title: 'Конфликт модов (миксины)',
        reason: 'Моды меняют один и тот же код игры и мешают друг другу — падение на этапе загрузки миксинов.',
        fix: 'Отключайте моды по половине (Сборка → Моды) и запускайте заново: так найдётся виновник. Чаще всего конфликтуют OptiFine с Sodium/Iris и две версии одной библиотеки.'
      },
      {
        code: 'mod-crash',
        title: 'Падение из-за мода',
        reason: 'Игра упала с ошибкой Java во время загрузки модов.',
        fix: 'Посмотрите строки после «Caused by» в отчёте ниже — там имя мода.'
      }
    ],
    reportPath: '/demo/crash-reports/crash-2026-12-06_10.24.18-client.txt',
    reportName: 'crash-2026-12-06_10.24.18-client.txt',
    logPath: '/demo/logs/latest.log',
    excerpt: 'java.lang.NoSuchMethodError: net.fabricmc.api.ModInitializer'
  };

  return {
    platform: 'linux',
    // Только для тестов интерфейса: даёт отправить событие вручную.
    emitCrash: (diagnosis) => emit('game-crash', diagnosis || DEMO_DIAGNOSIS),
    on(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
      return () => {};
    },
    app: {
      info: () => ok({
        version: '2.1.0',
        platform: 'linux',
        dir: '~/ProtoPrismMC',
        rootDir: '~/ProtoPrismMC',
        electron: '33.2.0',
        node: '20.18.0',
        totalMemoryGb: 16,
        freeMemoryGb: 7.8,
        cpu: 'AMD Ryzen 7 5800H',
        cores: 16
      }),
      openPath: () => ok({ ok: true }),
      openExternal: () => ok({ ok: true }),
      selectFolder: () => ok({ path: null }),
      selectJava: () => ok({ path: null }),
      openLog: (kind) => ok({ ok: true, kind })
    },
    versions: {
      list: () => ok({
        versions: VERSIONS.map((id, i) => ({ id, type: i === 0 ? 'release' : 'release', latest: i === 0 })),
        latest: VERSIONS[0]
      }),
      loaders: (mcVersion) => ok({
        fabric: [{ version: '0.16.9', stable: true }],
        forge: [{ version: '47.4.0', channel: 'recommended' }],
        neoforge: [{ version: '21.4.132', channel: 'latest' }],
        quilt: []
      }),
      installed: () => ok(instances.map((i) => ({ id: i.id, version: i.version, loader: i.loader })))
    },
    auth: {
      providers: () => ok([
        { id: 'elyby', label: 'Ely.by', registerUrl: 'https://ely.by/register' },
        { id: 'custom', label: 'Другой authlib-injector сервер' },
        { id: 'offline', label: 'Без авторизации' }
      ]),
      list: () => ok(accounts),
      login: async (creds) => {
        await delay(null, 700);
        if (creds.mode === 'offline') {
          const account = { id: `offline:${creds.username}`, mode: 'offline', username: creds.username, uuid: '00000000-0000-0000-0000-000000000000', active: true };
          accounts.forEach((a) => (a.active = false));
          accounts.unshift(account);
          return ok({ account });
        }
        if (!creds.password || creds.password.length < 4) {
          return { ok: false, error: 'Неверный логин или пароль' };
        }
        const account = { id: 'elyby:demo', mode: 'elyby', username: creds.username, uuid: '7c2b1e22-a1b4-4de4-aa77-f1e32e5cb2a1', authServer: 'https://authserver.ely.by', active: true };
        accounts.forEach((a) => (a.active = false));
        accounts.unshift(account);
        return ok({ account });
      },
      logout: (id) => ok({ ok: true }),
      setActive: (id) => ok({ account: accounts.find((a) => a.id === id) }),
      skin: () => ok({ skin: null, cape: null })
    },
    instances: {
      list: async () => ok(instances.map((i) => ({
        ...i,
        exists: true,
        iconData: customIcons[i.id] || demoIcon(i.icon)
      }))),
      icons: () => ok({
        presets: ICON_NAMES,
        data: Object.fromEntries(ICON_NAMES.map((name) => [name, demoIcon(name)]))
      }),
      setIcon: (id, preset) => {
        const instance = instances.find((i) => i.id === id);
        if (!instance) return { ok: false, error: 'Сборка не найдена' };
        if (preset !== 'letter' && !ICON_SVG[preset]) return { ok: false, error: 'Неизвестная иконка' };
        instance.icon = preset;
        delete customIcons[id];
        return ok({ icon: preset });
      },
      pickIcon: async (id) => {
        // В браузере файлового диалога нет: отдаём заранее собранную картинку.
        const instance = instances.find((i) => i.id === id);
        if (!instance) return { ok: false, error: 'Сборка не найдена' };
        customIcons[id] = DEMO_CUSTOM_ICON;
        instance.icon = 'custom';
        return ok({ icon: 'custom', dataUrl: DEMO_CUSTOM_ICON });
      },
      iconData: (id) => ok({ dataUrl: customIcons[id] || null }),
      create: (data) => {
        const id = `${data.loader}-${data.version}-${Date.now()}`;
        const instance = { id, name: data.name, version: data.version, loader: data.loader || 'vanilla', loaderVersion: '', modsCount: 0, memory: { ...memory }, playTimeMinutes: 0, lastPlayed: null, createdAt: Date.now() };
        instances.push(instance);
        return ok(instance);
      },
      // Мост вызывает update(id, patch) — как в preload.js (Electron).
      // Раньше здесь ждали { id, patch }, и в демо «Изменить» не работало.
      update: (id, patch) => {
        const key = typeof id === 'object' && id !== null ? id.id : id;
        const changes = (typeof id === 'object' && id !== null ? id.patch : patch) || {};
        const instance = instances.find((i) => i.id === key);
        if (!instance) return { ok: false, error: 'Сборка не найдена' };
        Object.assign(
          instance,
          changes,
          changes.memory ? { memory: { ...(instance.memory || memory), ...changes.memory } } : {}
        );
        return ok(instance);
      },
      remove: (id, opts = {}) => {
        const key = typeof id === 'object' && id !== null ? id.id : id;
        const index = instances.findIndex((i) => i.id === key);
        if (index >= 0) instances.splice(index, 1);
        return ok({ ok: true, deleteFiles: Boolean(opts && opts.deleteFiles) });
      },
      duplicate: (id) => {
        const source = instances.find((i) => i.id === id) || instances[0];
        if (!source) return { ok: false, error: 'Сборка не найдена' };
        const copy = {
          ...source,
          id: `${source.id}-copy-${instances.length}`,
          name: `${source.name} (копия)`,
          playTimeMinutes: 0,
          lastPlayed: null,
          createdAt: Date.now()
        };
        instances.push(copy);
        return ok(copy);
      },
      openFolder: () => ok({ path: '~/ProtoPrismMC/instances/demo/minecraft' }),
      installLoader: async (id) => {
        // Задержка ~2.5 с: в демо видно таймер и статус установки.
        await delay(null, 2500);
        const instance = instances.find((i) => i.id === id);
        if (instance) instance.loaderInstalled = true;
        return ok({ id, loader: (instance && instance.loader) || 'fabric' });
      }
    },
    mods: {
      search: async (params = {}) => {
        await delay(null, 400);
        const type = params.type || 'mod';
        const catalog = type === 'resourcepack' ? PACK_CATALOG : type === 'shader' ? SHADER_CATALOG : MOD_CATALOG;
        const query = String(params.query || '').toLowerCase();
        const mods = catalog
          .filter((m) => !query || m.name.toLowerCase().includes(query) || m.description.toLowerCase().includes(query))
          .map((m) => ({
            ...m,
            type,
            gameVersions: [params.version || '1.21.4', '1.20.1'],
            source: 'modrinth',
            url: `https://modrinth.com/${type === 'mod' ? 'mod' : type}/${m.id}`
          }));
        return ok({ mods, total: mods.length });
      },
      searchCurseForge: async () => ok({ mods: [], total: 0, requiresKey: true, message: 'Для CurseForge нужен API-ключ. Получите его на console.curseforge.com и вставьте в настройках.' }),
      install: async ({ instanceId, projectId, type = 'mod' }) => {
        await delay(null, 900);
        const ext = type === 'mod' ? '.jar' : '.zip';
        const key = `${instanceId}:${type}`;
        installed[key] = [...(installed[key] || []), `${projectId}-demo${ext}`];
        const instance = instances.find((i) => i.id === instanceId);
        if (instance && type === 'mod') instance.modsCount = (instance.modsCount || 0) + 1;
        return ok({ ok: true, files: [`${projectId}-demo${ext}`], missingDependencies: [] });
      },
      installCurseForge: () => ({ ok: false, error: 'Нужен API-ключ CurseForge' }),
      installed: (instanceId, type = 'mod') =>
        ok(
          (installed[`${instanceId}:${type}`] || (type === 'mod' ? installed[instanceId] : []) || []).map((name) => ({
            name,
            enabled: !name.endsWith('.disabled'),
            size: 1024 * 512
          }))
        ),
      remove: ({ instanceId, name, type = 'mod' }) => {
        const key = `${instanceId}:${type}`;
        installed[key] = (installed[key] || []).filter((n) => n !== name);
        return ok({ ok: true });
      },
      toggle: ({ instanceId, name, type = 'mod' }) => {
        const key = `${instanceId}:${type}`;
        installed[key] = (installed[key] || []).map((n) =>
          n === name ? (n.endsWith('.jar') || n.endsWith('.zip') ? `${n}.disabled` : n.replace(/\.disabled$/, '')) : n
        );
        return ok({ ok: true });
      },
      addFile: ({ instanceId, name, type = 'mod' }) => {
        installed[`${instanceId}:${type}`] = [...(installed[`${instanceId}:${type}`] || []), name];
        return ok({ ok: true, name });
      },
      setCurseForgeKey: () => ok({ ok: true })
    },
    launcher: {
      prepare: () => ok({ command: 'java', args: [], java: 'java' }),
      status: () => ok({ running: demoRunning, pid: demoRunning ? 4242 : null }),
      kill: () => {
        demoRunning = false;
        emit('game-state', { state: 'stopped', code: 0 });
        return ok({ killed: true });
      },
      play: async () => {
        const stages = [
          { phase: 'start', total: 6, done: 0 },
          { phase: 'java', total: 240, done: 60 },
          { phase: 'client', total: 6, done: 1 },
          { phase: 'libraries', total: 6, done: 3 },
          { phase: 'assets', total: 3800, done: 1200 },
          { phase: 'assets', total: 3800, done: 3800 },
          { phase: 'done', total: 6, done: 6 }
        ];
        let i = 0;
        await new Promise((resolve) => {
          const timer = setInterval(() => {
            if (i >= stages.length) {
              clearInterval(timer);
              resolve();
              return;
            }
            emit('progress', stages[i++]);
          }, 550);
        });
        emit('game-log', { line: '[demo] Запуск отключён в режиме предпросмотра' });
        demoRunning = true;
        emit('game-state', { state: 'running', pid: 4242 });
        // Один раз показываем, как выглядит разбор падения: иначе этот экран
        // в предпросмотре не увидеть (реальная игра тут не запускается).
        if (!demoCrashedOnce) {
          demoCrashedOnce = true;
          setTimeout(() => {
            if (!demoRunning) return;
            demoRunning = false;
            emit('game-log', { line: '[err] java.lang.NoSuchMethodError: net.fabricmc.api.ModInitializer' });
            emit('game-crash', DEMO_DIAGNOSIS);
            emit('game-state', { state: 'stopped', code: 1, diagnosis: DEMO_DIAGNOSIS });
          }, 2500);
        }
        return ok({ pid: 4242, version: 'demo' });
      }
    },
    settings: {
      get: () => ok(settings),
      set: (patch) => {
        Object.assign(settings, patch);
        if (patch.memory) settings.memory = { ...memory, ...patch.memory };
        return ok(settings);
      }
    }
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createMock };
}

// В браузере (npm run preview / GitHub Pages) мост создаётся сразу;
// в Electron window.protoprism уже есть из preload.js.
if (typeof window !== 'undefined') {
  window.ProtoPrismMock = createMock;
  if (!window.protoprism) window.protoprism = createMock();
}

