'use strict';

/**
 * Генерирует векторный скриншот интерфейса для сайта (site/assets/hero-screenshot.svg).
 * Если в системе есть rsvg-convert или ImageMagick с SVG-делегатом, дополнительно
 * сохраняется PNG для соцсетей.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OUT_DIR = path.resolve(__dirname, '../site/assets');
const OUT_PNG = path.join(OUT_DIR, 'hero-screenshot.png');
// Номер версии в сайдбаре — тот же, что в package.json (его же обновляет set-version).
const APP_VERSION = require('../package.json').version;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Иконки сборок на скриншоте — те же файлы, что в приложении (набор из
 * Prism Launcher). Встраиваем их как <image> со скруглением, как в интерфейсе.
 */
const PRESET_ICONS = require('../electron/core/preset-icons');

function presetIcon(name, clipId) {
  const body = PRESET_ICONS[name];
  if (!body) return '';
  const svg = body.trim().startsWith('<svg')
    ? body
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">${body}</svg>`;
  const href = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  return `<clipPath id="${clipId}"><rect width="34" height="34" rx="8"/></clipPath>
    <image href="${href}" width="34" height="34" clip-path="url(#${clipId})"/>`;
}

const instances = [
  { name: 'Create 1.20.1', sub: '1.20.1 · Forge 47.4.0 · 12 модов', active: false, letter: 'C' },
  { name: 'Sodium+', sub: '1.21.4 · Fabric 0.16.9 · 5 модов', active: true, letter: 'S' },
  { name: 'Ванильная 1.21.5', sub: '1.21.5 · Vanilla · 0 модов', active: false, letter: 'В' }
];

const mods = [
  { name: 'sodium-0.6.9.jar', on: true },
  { name: 'iris-1.8.1.jar', on: true },
  { name: 'fabric-api-0.119.jar', on: true },
  { name: 'modmenu-11.0.3.jar', on: false }
];

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="820" viewBox="0 0 1280 820">
  <defs>
    <clipPath id="round"><rect x="0" y="0" width="1280" height="820" rx="12"/></clipPath>
  </defs>

  <g clip-path="url(#round)">
    <rect width="1280" height="820" fill="#15171c"/>

    <!-- Сайдбар -->
    <rect x="0" y="0" width="240" height="820" fill="#1a1d23"/>
    <line x1="240" y1="0" x2="240" y2="820" stroke="#2c3038"/>
    <rect x="20" y="24" width="32" height="32" rx="7" fill="#24272f" stroke="#2c3038"/>
    <text x="29" y="46" font-family="Segoe UI, sans-serif" font-size="15" font-weight="600" fill="#e6e8ec">P</text>
    <text x="62" y="38" font-family="Segoe UI, sans-serif" font-size="14" font-weight="600" fill="#e6e8ec">ProtoPrismMC</text>
    <text x="62" y="53" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad">Minecraft ${APP_VERSION}</text>

    ${['Играть', 'Сборка', 'Настройки']
      .map((label, i) => {
        const y = 86 + i * 36;
        const active = i === 0;
        return `<rect x="16" y="${y}" width="208" height="30" rx="6" fill="${active ? 'rgba(63,157,99,0.14)' : 'transparent'}"/>
    <text x="28" y="${y + 20}" font-family="Segoe UI, sans-serif" font-size="13" font-weight="${active ? 600 : 400}" fill="${active ? '#e6e8ec' : '#9aa1ad'}">${label}</text>`;
      })
      .join('\n    ')}

    <!-- Аккаунт -->
    <rect x="16" y="742" width="208" height="54" rx="8" fill="#1e2128" stroke="#2c3038"/>
    <rect x="26" y="752" width="32" height="32" rx="7" fill="#24272f" stroke="#2c3038"/>
    <text x="36" y="773" font-family="Segoe UI, sans-serif" font-size="13" font-weight="600" fill="#e6e8ec">P</text>
    <text x="68" y="767" font-family="Segoe UI, sans-serif" font-size="13" font-weight="600" fill="#e6e8ec">ProtoPrism</text>
    <text x="68" y="782" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad">Ely.by</text>
    <text x="196" y="776" font-family="Segoe UI, sans-serif" font-size="15" fill="#9aa1ad">›</text>

    <!-- Заголовок -->
    <text x="272" y="60" font-family="Segoe UI, sans-serif" font-size="26" font-weight="600" fill="#e6e8ec">Играть</text>
    <text x="272" y="84" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Minecraft 1.21.5 · Vanilla</text>
    <rect x="1098" y="34" width="150" height="36" rx="9" fill="#3f9d63"/>
    <text x="1173" y="57" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" font-weight="600" fill="#ffffff">Новая сборка</text>

    <!-- Список сборок -->
    <text x="272" y="124" font-family="Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#9aa1ad" letter-spacing="0.8">МОИ СБОРКИ</text>
    <text x="905" y="124" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="12" fill="#9aa1ad">3</text>

    ${[
      ['grass', 'Ванильная 1.21.5', '1.21.5 · Vanilla', '0 мод.', false],
      ['gear', 'Create 1.20.1', '1.20.1 · Forge 47.4.0', '3 мод.', false],
      ['creeper', 'Sodium+', '1.21.4 · Fabric 0.16.9', '5 мод.', true]
    ]
      .map(([icon, name, sub, mods, selected], i) => {
        const y = 140 + i * 66;
        return `<rect x="272" y="${y}" width="618" height="58" rx="10" fill="${selected ? 'rgba(63,157,99,0.14)' : '#1e2128'}" stroke="${selected ? 'rgba(63,157,99,0.45)' : '#2c3038'}"/>
    <g transform="translate(284 ${y + 12})">${presetIcon(icon, `clip-row-${i}`)}</g>
    <rect x="284" y="${y + 12}" width="34" height="34" rx="8" fill="none" stroke="${selected ? 'rgba(63,157,99,0.45)' : '#3a3f49'}"/>
    <text x="332" y="${y + 25}" font-family="Segoe UI, sans-serif" font-size="14" font-weight="600" fill="#e6e8ec">${name}</text>
    <text x="332" y="${y + 43}" font-family="Segoe UI, sans-serif" font-size="12" fill="#9aa1ad">${sub}</text>
    <text x="790" y="${y + 34}" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="12" fill="#9aa1ad">${mods}</text>
    <rect x="800" y="${y + 16}" width="78" height="26" rx="7" fill="#3f9d63"/>
    <text x="839" y="${y + 33}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#ffffff">Играть</text>`;
      })
      .join('\n    ')}

    <!-- Панель выбранной сборки -->
    <rect x="906" y="140" width="342" height="438" rx="12" fill="#1e2128" stroke="#2c3038"/>
    <g transform="translate(922 156) scale(1.176)">${presetIcon('creeper', 'clip-panel')}</g>
    <rect x="922" y="156" width="40" height="40" rx="9" fill="none" stroke="#3a3f49"/>
    <text x="974" y="170" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad" letter-spacing="0.8">ВЫБРАННАЯ СБОРКА</text>
    <text x="974" y="190" font-family="Segoe UI, sans-serif" font-size="18" font-weight="600" fill="#e6e8ec">Sodium+</text>

    ${['Fabric 0.16.9', '5 модов', '6G ОЗУ']
      .map((chip, i) => {
        const x = 922 + chip.length * 6.4 * 0 + [0, 92, 158][i];
        const w = [84, 58, 64][i];
        return `<rect x="${x}" y="210" width="${w}" height="24" rx="12" fill="none" stroke="#3a3f49"/>
    <text x="${x + w / 2}" y="226" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="11.5" fill="#9aa1ad">${chip}</text>`;
      })
      .join('\n    ')}

    <!-- Свойства -->
    <rect x="922" y="250" width="310" height="170" rx="9" fill="#2c3038"/>
    ${[
      ['Версия', 'Minecraft 1.21.4'],
      ['Загрузчик', 'Fabric 0.16.9'],
      ['Контент', '5 модов'],
      ['Последний запуск', '3 дня назад'],
      ['Игровое время', '5 ч 20 мин']
    ]
      .map(([label, value], i) => {
        const y = 250 + i * 34;
        return `<rect x="923" y="${y + 1}" width="308" height="32" fill="#24272f"/>
    <text x="935" y="${y + 21}" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">${label}</text>
    <text x="1219" y="${y + 21}" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#e6e8ec">${value}</text>`;
      })
      .join('\n    ')}

    <!-- Кнопки панели -->
    <rect x="922" y="436" width="310" height="40" rx="9" fill="#3f9d63"/>
    <text x="1077" y="461" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="14" font-weight="600" fill="#ffffff">▶  ИГРАТЬ</text>
    <rect x="922" y="486" width="310" height="36" rx="9" fill="none" stroke="#3a3f49"/>
    <text x="1077" y="509" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#e6e8ec">Папка сборки</text>
    <text x="922" y="544" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Готово к запуску</text>
    <text x="922" y="566" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Моды и ресурспаки</text>
    <text x="1058" y="566" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Настройки сборки</text>
    <text x="922" y="588" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Дублировать</text>
    <text x="1018" y="588" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Удалить</text>

    <!-- Журнал -->
    <rect x="272" y="632" width="976" height="44" rx="10" fill="#1e2128" stroke="#2c3038"/>
    <text x="296" y="659" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Журнал запуска</text>
    <text x="1224" y="659" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">▸</text>
  </g>
</svg>
`;

const svgFile = path.join(OUT_DIR, 'hero-screenshot.svg');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(svgFile, svg, 'utf8');
console.log(`SVG: ${svgFile}`);

// PNG нужен только для соцсетей — если конвертера нет, спокойно пропускаем.
for (const [cmd, args] of [
  ['rsvg-convert', ['-w', '1280', '-h', '820', '-o', OUT_PNG, svgFile]],
  ['convert', [svgFile, OUT_PNG]]
]) {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    console.log(`PNG: ${OUT_PNG}`);
    break;
  } catch {
    /* конвертера нет — остаётся только SVG */
  }
}
