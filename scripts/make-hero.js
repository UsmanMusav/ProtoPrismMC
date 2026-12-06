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

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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
    <text x="62" y="53" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad">Minecraft 2.0.0</text>

    ${['Играть', 'Сборка', 'Настройки']
      .map((label, i) => {
        const y = 86 + i * 36;
        const active = i === 1;
        return `<rect x="16" y="${y}" width="208" height="30" rx="6" fill="${active ? 'rgba(63,157,99,0.14)' : 'transparent'}"/>
    <text x="28" y="${y + 20}" font-family="Segoe UI, sans-serif" font-size="13" font-weight="${active ? 600 : 400}" fill="${active ? '#e6e8ec' : '#9aa1ad'}">${label}</text>`;
      })
      .join('\n    ')}

    <!-- Плашка аккаунта -->
    <rect x="16" y="742" width="208" height="54" rx="8" fill="#1e2128" stroke="#2c3038"/>
    <rect x="26" y="752" width="32" height="32" rx="7" fill="#24272f" stroke="#2c3038"/>
    <text x="36" y="773" font-family="Segoe UI, sans-serif" font-size="13" font-weight="600" fill="#e6e8ec">P</text>
    <text x="68" y="767" font-family="Segoe UI, sans-serif" font-size="13" font-weight="600" fill="#e6e8ec">ProtoPrism</text>
    <text x="68" y="782" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad">Ely.by</text>
    <text x="196" y="776" font-family="Segoe UI, sans-serif" font-size="15" fill="#9aa1ad">›</text>

    <!-- Заголовок -->
    <text x="272" y="60" font-family="Segoe UI, sans-serif" font-size="26" font-weight="600" fill="#e6e8ec">Сборка</text>
    <text x="272" y="84" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Sodium+ · Minecraft 1.21.4 · Fabric</text>
    <rect x="1064" y="34" width="184" height="36" rx="7" fill="#15171c" stroke="#3a3f49"/>
    <text x="1080" y="57" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#e6e8ec">Sodium+</text>
    <text x="1228" y="57" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad">▾</text>

    <!-- Левое меню разделов -->
    <rect x="272" y="112" width="210" height="404" rx="10" fill="#1e2128" stroke="#2c3038"/>
    ${[
      ['Моды', '12', false],
      ['Ресурспаки', '4', true],
      ['Шейдеры', '2', false]
    ]
      .map(([label, count, active], i) => {
        const y = 122 + i * 38;
        return `<rect x="280" y="${y}" width="194" height="32" rx="7" fill="${active ? 'rgba(63,157,99,0.14)' : 'transparent'}"/>
    <text x="292" y="${y + 21}" font-family="Segoe UI, sans-serif" font-size="13" font-weight="${active ? 600 : 400}" fill="${active ? '#e6e8ec' : '#9aa1ad'}">${label}</text>
    <text x="462" y="${y + 21}" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="11.5" fill="${active ? '#52b678' : '#9aa1ad'}">${count}</text>`;
      })
      .join('\n    ')}
    <line x1="286" y1="244" x2="468" y2="244" stroke="#2c3038"/>
    <text x="292" y="276" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Открыть папку</text>
    <text x="292" y="304" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Настройки сборки</text>

    <!-- Заголовок раздела -->
    <text x="500" y="140" font-family="Segoe UI, sans-serif" font-size="17" font-weight="600" fill="#e6e8ec">Ресурспаки</text>
    <rect x="946" y="118" width="136" height="32" rx="7" fill="none" stroke="#3a3f49"/>
    <text x="1014" y="139" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Добавить файл</text>
    <rect x="1090" y="118" width="158" height="32" rx="7" fill="#3f9d63"/>
    <text x="1169" y="139" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12.5" font-weight="500" fill="#ffffff">Найти в Modrinth</text>

    <!-- Таблица файлов -->
    <rect x="500" y="168" width="748" height="348" rx="10" fill="#1e2128" stroke="#2c3038"/>
    <rect x="500" y="168" width="748" height="34" rx="10" fill="#1a1d23"/>
    <text x="516" y="190" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad" letter-spacing="0.5">НАЗВАНИЕ</text>
    <text x="1132" y="190" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="11" fill="#9aa1ad" letter-spacing="0.5">РАЗМЕР</text>
    <line x1="500" y1="202" x2="1248" y2="202" stroke="#2c3038"/>

    ${[
      ['Faithful 32x.zip', '1.8 МБ', true],
      ['Fresh Animations.zip', '4.2 МБ', true],
      ['Bare Bones.zip', '980 КБ', false],
      ['stay-true-1.21.zip', '12.4 МБ', true]
    ]
      .map(([name, size, on], i) => {
        const y = 236 + i * 42;
        return `<line x1="500" y1="${y + 18}" x2="1248" y2="${y + 18}" stroke="#2c3038"/>
    <rect x="514" y="${y - 2}" width="16" height="16" rx="4" fill="${on ? '#3f9d63' : '#15171c'}" stroke="${on ? '#3f9d63' : '#3a3f49'}"/>
    ${on ? `<path d="M518 ${y + 6} l3 3 l6 -7" fill="none" stroke="#fff" stroke-width="2"/>` : ''}
    <text x="546" y="${y + 11}" font-family="Segoe UI, sans-serif" font-size="13" fill="${on ? '#e6e8ec' : '#9aa1ad'}" text-decoration="${on ? 'none' : 'line-through'}">${name}</text>
    <text x="1132" y="${y + 11}" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="12" fill="#9aa1ad">${size}</text>
    <text x="1222" y="${y + 11}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" fill="#9aa1ad">✕</text>`;
      })
      .join('\n    ')}

    <!-- Журнал -->
    <rect x="272" y="540" width="976" height="44" rx="10" fill="#1e2128" stroke="#2c3038"/>
    <text x="296" y="567" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Журнал запуска</text>
    <text x="1224" y="567" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">▸</text>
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
