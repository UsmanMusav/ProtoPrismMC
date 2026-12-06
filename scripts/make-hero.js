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

    ${['Играть', 'Моды', 'Настройки']
      .map((label, i) => {
        const y = 86 + i * 36;
        const active = i === 0;
        return `<rect x="16" y="${y}" width="208" height="30" rx="6" fill="${active ? '#282c34' : 'transparent'}"/>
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
    <text x="272" y="60" font-family="Segoe UI, sans-serif" font-size="26" font-weight="600" fill="#e6e8ec">Играть</text>
    <text x="272" y="84" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Minecraft 1.21.5 · Fabric</text>
    <rect x="1108" y="36" width="140" height="34" rx="7" fill="#5b8def"/>
    <text x="1178" y="58" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="13" font-weight="600" fill="#ffffff">Новая сборка</text>

    <!-- Карточка выбранной сборки -->
    <rect x="272" y="112" width="976" height="176" rx="10" fill="#1e2128" stroke="#2c3038"/>
    <text x="296" y="142" font-family="Segoe UI, sans-serif" font-size="11.5" fill="#9aa1ad" letter-spacing="0.8">ВЫБРАННАЯ СБОРКА</text>
    <text x="296" y="178" font-family="Segoe UI, sans-serif" font-size="24" font-weight="600" fill="#e6e8ec">Sodium+</text>
    ${['1.21.4', 'Fabric 0.16.9', '5 модов', '4G ОЗУ']
      .map((chip, i) => {
        const w = [58, 118, 76, 66][i];
        const x = 296 + [0, 66, 192, 276][i];
        return `<rect x="${x}" y="196" width="${w}" height="24" rx="5" fill="none" stroke="#3a3f49"/>
    <text x="${x + w / 2}" y="212" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12" fill="${i === 0 ? '#e6e8ec' : '#9aa1ad'}">${chip}</text>`;
      })
      .join('\n    ')}
    <rect x="296" y="238" width="104" height="30" rx="6" fill="none" stroke="#3a3f49"/>
    <text x="348" y="258" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Папка сборки</text>
    <text x="416" y="258" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Готово к запуску</text>

    <rect x="1084" y="170" width="140" height="48" rx="8" fill="#4caf7d"/>
    <text x="1154" y="200" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="15" font-weight="600" fill="#10231a">▶  ИГРАТЬ</text>

    <!-- Мои сборки -->
    <text x="272" y="330" font-family="Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#9aa1ad" letter-spacing="0.6">МОИ СБОРКИ</text>

    ${instances
      .map((inst, i) => {
        const x = 272 + i * 330;
        const selected = inst.name === 'Sodium+';
        return `<rect x="${x}" y="348" width="316" height="168" rx="10" fill="#1e2128" stroke="${selected ? '#5b8def' : '#2c3038'}"/>
    <rect x="${x + 16}" y="364" width="38" height="38" rx="8" fill="#24272f" stroke="#2c3038"/>
    <text x="${x + 35}" y="390" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="14" font-weight="600" fill="#9aa1ad">${esc(inst.letter)}</text>
    <text x="${x + 66}" y="382" font-family="Segoe UI, sans-serif" font-size="14.5" font-weight="600" fill="#e6e8ec">${esc(inst.name)}</text>
    <text x="${x + 66}" y="399" font-family="Segoe UI, sans-serif" font-size="11.5" fill="#9aa1ad">${esc(inst.sub)}</text>
    ${selected ? `<rect x="${x + 226}" y="366" width="76" height="20" rx="4" fill="none" stroke="#2c3038"/>
    <text x="${x + 264}" y="380" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="10.5" fill="#9aa1ad">ВЫБРАНА</text>` : ''}
    <text x="${x + 16}" y="428" font-family="Segoe UI, sans-serif" font-size="11.5" fill="#9aa1ad">${inst.name === 'Create 1.20.1' ? '12 модов · 2 часа назад' : inst.name === 'Sodium+' ? '5 модов · вчера' : '0 модов · 3 дня назад'}</text>
    <rect x="${x + 16}" y="472" width="72" height="30" rx="6" fill="#5b8def"/>
    <text x="${x + 52}" y="492" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12.5" font-weight="500" fill="#ffffff">Играть</text>
    <rect x="${x + 94}" y="472" width="60" height="30" rx="6" fill="none" stroke="#3a3f49"/>
    <text x="${x + 124}" y="492" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Моды</text>
    <rect x="${x + 160}" y="472" width="84" height="30" rx="6" fill="none" stroke="#3a3f49"/>
    <text x="${x + 202}" y="492" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#9aa1ad">Изменить</text>
    <text x="${x + 280}" y="492" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="14" fill="#9aa1ad">✕</text>`;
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
