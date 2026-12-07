'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Безопасный мост: рендерер не получает Node.js, только перечисленные методы.
 * Источник событий — window.protoprism.on('progress'| 'game-log' | 'game-exit', cb).
 */
const listeners = new Map();

ipcRenderer.on('launcher-event', (_event, payload) => {
  const handlers = listeners.get(payload.type) || [];
  for (const handler of handlers) handler(payload.data);
});

function on(type, handler) {
  if (!listeners.has(type)) listeners.set(type, []);
  listeners.get(type).push(handler);
  return () => {
    const list = listeners.get(type) || [];
    const index = list.indexOf(handler);
    if (index >= 0) list.splice(index, 1);
  };
}

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('protoprism', {
  platform: process.platform,
  versions: {
    list: (opts) => invoke('versions:list', opts),
    loaders: (mcVersion) => invoke('versions:loaders', mcVersion),
    listInstalled: () => invoke('versions:installed')
  },
  auth: {
    providers: () => invoke('auth:providers'),
    list: () => invoke('auth:list'),
    login: (creds) => invoke('auth:login', creds),
    logout: (id) => invoke('auth:logout', id),
    setActive: (id) => invoke('auth:setActive', id),
    skin: (uuid) => invoke('auth:skin', uuid),
    openExternal: (url) => invoke('app:openExternal', url)
  },
  instances: {
    list: () => invoke('instances:list'),
    create: (data) => invoke('instances:create', data),
    update: (id, patch) => invoke('instances:update', { id, patch }),
    remove: (id, opts) => invoke('instances:remove', { id, opts }),
    duplicate: (id, name) => invoke('instances:duplicate', { id, name }),
    openFolder: (id) => invoke('instances:openFolder', id),
    // Иконки: набор пресетов, выбор своей картинки, чтение своей картинки.
    icons: () => invoke('instances:icons'),
    setIcon: (id, preset) => invoke('instances:setIcon', { id, preset }),
    pickIcon: (id) => invoke('instances:pickIcon', id),
    iconData: (id) => invoke('instances:iconData', id),
    installLoader: (id) => invoke('instances:installLoader', id)
  },
  mods: {
    search: (params) => invoke('mods:search', params),
    searchCurseForge: (params) => invoke('mods:curseforge', params),
    install: (params) => invoke('mods:install', params),
    installCurseForge: (params) => invoke('mods:installCurseForge', params),
    // type: 'mod' | 'resourcepack' | 'shader'
    installed: (instanceId, type) => invoke('mods:installed', instanceId, type),
    remove: (params) => invoke('mods:remove', params),
    toggle: (params) => invoke('mods:toggle', params),
    addFile: (params) => invoke('mods:addFile', params),
    setCurseForgeKey: (key) => invoke('mods:setKey', key)
  },
  launcher: {
    play: (payload) => invoke('launch:play', payload),
    kill: () => invoke('launch:kill'),
    status: () => invoke('launch:status'),
    prepare: (payload) => invoke('launch:prepare', payload)
  },
  settings: {
    get: () => invoke('settings:get'),
    set: (patch) => invoke('settings:set', patch)
  },
  app: {
    info: () => invoke('app:info'),
    openPath: (target) => invoke('app:openPath', target),
    // kind: 'report' — отчёт краша, 'log' — журнал игры, 'folder' — папка отчётов.
    openLog: (kind) => invoke('app:openLog', kind),
    selectFolder: () => invoke('app:selectFolder'),
    selectJava: () => invoke('app:selectJava'),
    openExternal: (url) => invoke('app:openExternal', url)
  },
  on
});
