'use strict';

/**
 * Зеркала для скачивания игры и загрузчиков.
 *
 * В России (и не только) официальные адреса Mojang и Fabric часто недоступны
 * или отдают страницу-заглушку провайдера вместо файла. Тогда загрузчик
 * «ставится», но его jar оказывается мусором — и Java падает с
 * «Could not find or load main class ...KnotClient» либо лаунчер пишет,
 * что не удаётся найти Fabric Loader.
 *
 * Поэтому каждый официальный адрес имеет зеркало. Скачивание всегда идёт
 * сначала на официальный сервер, а зеркало используется только как запасное.
 * Источник BMCLAPI (https://bmclapi.bangbang93.com) — некоммерческий
 * прокси-кэш файлов Minecraft; при использовании он указывается в журнале.
 */

const BMCLAPI = 'https://bmclapi2.bangbang93.com';

/** Официальный префикс → путь на зеркале. Порядок важен: длинные раньше коротких. */
const MIRROR_RULES = [
  ['https://launchermeta.mojang.com', ''],
  ['https://piston-meta.mojang.com', ''],
  ['https://launcher.mojang.com', ''],
  ['https://piston-data.mojang.com', ''],
  ['https://libraries.minecraft.net', '/maven'],
  ['https://resources.download.minecraft.net', '/assets'],
  ['https://meta.fabricmc.net', '/fabric-meta'],
  ['https://meta2.fabricmc.net', '/fabric-meta'],
  ['https://maven.fabricmc.net', '/maven'],
  ['https://maven.minecraftforge.net', '/maven'],
  ['https://files.minecraftforge.net/maven', '/maven'],
  ['https://maven.neoforged.net/releases', '/maven'],
  ['https://maven.quiltmc.org/repository/release', '/maven'],
  ['https://repo1.maven.org/maven2', '/maven']
];

/**
 * Адрес того же файла на зеркале. Если адрес уже зеркальный или неизвестен —
 * возвращает null (нечего дублировать).
 * @param {string} url
 * @returns {string|null}
 */
function mirrorUrl(url) {
  const raw = String(url || '');
  if (!raw || raw.startsWith(BMCLAPI)) return null;

  for (const [origin, prefix] of MIRROR_RULES) {
    if (!raw.startsWith(origin)) continue;
    const rest = raw.slice(origin.length);
    return `${BMCLAPI}${prefix}${rest}`;
  }
  return null;
}

/**
 * Список всех вариантов адреса: сам адрес, затем зеркало.
 * Дубликаты убираются, нераспознанные проходят как есть.
 * @param {string|string[]} source
 * @returns {string[]}
 */
function candidates(source) {
  // На вход может прийти и один адрес, и уже готовый список вариантов.
  const flat = (Array.isArray(source) ? source : [source]).flat(Infinity);
  const list = flat.filter(Boolean).map(String);
  const out = [];
  const push = (url) => {
    if (url && !out.includes(url)) out.push(url);
  };
  for (const url of list) push(url);
  for (const url of list) push(mirrorUrl(url));
  return out;
}

module.exports = { BMCLAPI, MIRROR_RULES, mirrorUrl, candidates };
