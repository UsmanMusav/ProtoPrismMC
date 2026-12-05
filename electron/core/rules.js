'use strict';

/**
 * Разбор "rules" из JSON версий (как в официальном лаунчере) и подстановка
 * аргументов вида ${auth_player_name}, ${game_directory} и т.п.
 */

function osName(platform = process.platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'osx';
  return 'linux';
}

function archName(arch = process.arch) {
  const aliases = { ia32: 'x86', x64: 'x86_64', arm64: 'arm64', arm: 'arm32' };
  return aliases[arch] || arch;
}

function matchRule(rule, ctx) {
  if (!rule || !rule.os) return true;
  if (rule.os.name && rule.os.name !== ctx.osName) return false;
  if (rule.os.arch) {
    const ruleArch = String(rule.os.arch);
    const implied = osName() === 'windows' ? (String(ctx.osArch) === 'x64' ? 'x86_64' : 'x86') : null;
    if (ruleArch !== ctx.osArch && !(implied && ruleArch === implied)) return false;
  }
  if (rule.os.version) {
    try {
      if (!ctx.osVersion || !new RegExp(rule.os.version).test(ctx.osVersion)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Правила Mojang: если rules нет — разрешено; иначе действует последнее
 * подходящее правило (allow/disallow).
 */
function rulesAllow(rules, ctx = {}) {
  if (!rules || !rules.length) return true;
  const context = {
    osName: osName(),
    osArch: archName(),
    osVersion: process.getSystemVersion ? process.getSystemVersion() : '',
    ...ctx
  };
  let allowed = false;
  for (const rule of rules) {
    if (matchRule(rule, context)) allowed = rule.action === 'allow';
  }
  return allowed;
}

function featureAllowed(features, wanted) {
  if (!wanted) return true;
  for (const [key, value] of Object.entries(wanted)) {
    if (Boolean(features[key]) !== Boolean(value)) return false;
  }
  return true;
}

function substitute(value, tokens) {
  return String(value).replace(/\$\{([^}]+)\}/g, (match, name) => {
    if (tokens[name] === undefined || tokens[name] === null) return match;
    return String(tokens[name]);
  });
}

function collectArgs(profile, key, ctx = {}) {
  const list = (profile.arguments && profile.arguments[key]) || [];
  const out = [];
  for (const item of list) {
    if (typeof item === 'string') {
      out.push(item);
    } else if (item && Array.isArray(item.value)) {
      if (!rulesAllow(item.rules, ctx)) continue;
      if (!featureAllowed(ctx.features || {}, item.features)) continue;
      out.push(...item.value);
    }
  }
  return out;
}

/**
 * JVM-аргументы. Для старых версий (minecraftArguments) собираем базовый набор.
 * Возвращает массив без подстановки "лишних" токенов, но с уже подставленными.
 */
function buildJvmArgs(profile, tokens, ctx = {}) {
  const context = { osName: osName(), osArch: archName(), ...ctx };
  let args = collectArgs(profile, 'jvm', context).map((a) => substitute(a, tokens));

  if (!args.length) {
    args = [
      `-Djava.library.path=${tokens.natives_directory}`,
      `-Dminecraft.launcher.brand=${tokens.launcher_name}`,
      `-Dminecraft.launcher.version=${tokens.launcher_version}`,
      '-cp',
      tokens.classpath || '${classpath}'
    ];
  }
  return args;
}

/** Игровые аргументы, включая современный и legacy формат. */
function buildGameArgs(profile, tokens, ctx = {}) {
  const context = { osName: osName(), osArch: archName(), ...ctx };
  let args = collectArgs(profile, 'game', context);

  if (!args.length && typeof profile.minecraftArguments === 'string') {
    args = profile.minecraftArguments.split(/\s+/).filter(Boolean);
  }
  if (!args.length) {
    args = ['--username', '${auth_player_name}', '--version', '${version_name}'];
  }
  return args.map((a) => substitute(a, tokens));
}

/** Есть ли в аргументах classpath (чтобы не добавлять второй -cp). */
function hasClasspath(args) {
  return args.some((a) => a === '-cp' || a === '-classpath' || /^-cp$/.test(a));
}

module.exports = {
  osName,
  archName,
  rulesAllow,
  featureAllowed,
  substitute,
  buildJvmArgs,
  buildGameArgs,
  hasClasspath
};
