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
    <linearGradient id="glow" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7c5cff" stop-opacity="0.30"/>
      <stop offset="1" stop-color="#22d3ee" stop-opacity="0.10"/>
    </linearGradient>
    <linearGradient id="play" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#34d399"/>
      <stop offset="1" stop-color="#22c1a0"/>
    </linearGradient>
    <linearGradient id="hero" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1b1f29"/>
      <stop offset="1" stop-color="#101318"/>
    </linearGradient>
    <linearGradient id="prog" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#7c5cff"/>
      <stop offset="1" stop-color="#22d3ee"/>
    </linearGradient>
    <clipPath id="round"><rect x="0" y="0" width="1280" height="820" rx="18"/></clipPath>
  </defs>

  <g clip-path="url(#round)">
    <rect width="1280" height="820" fill="#0b0d10"/>
    <ellipse cx="1080" cy="60" rx="520" ry="300" fill="url(#glow)"/>

    <!-- Сайдбар -->
    <rect x="0" y="0" width="246" height="820" fill="#0f1218"/>
    <line x1="246" y1="0" x2="246" y2="820" stroke="#ffffff" stroke-opacity="0.07"/>
    <rect x="22" y="24" width="38" height="38" rx="11" fill="#ffffff"/>
    <text x="34" y="50" font-family="Segoe UI, sans-serif" font-size="15" font-weight="800" fill="#111">P</text>
    <text x="72" y="42" font-family="Segoe UI, sans-serif" font-size="14" font-weight="800" letter-spacing="1.2"><tspan fill="#eef1f7">PROTO</tspan><tspan fill="#8f7cff">PRISM</tspan><tspan fill="#8b94a7" font-size="9.5" letter-spacing="1.4">MC</tspan></text>
    <text x="72" y="58" font-family="Segoe UI, sans-serif" font-size="10" fill="#8b94a7">Minecraft launcher 2.0.0</text>

    ${[['◈', 'Главная', 116, true], ['▤', 'Сборки', 162, false], ['✦', 'Моды', 208, false], ['◎', 'Аккаунт', 254, false], ['⚙', 'Настройки', 300, false]]
      .map(([ico, label, y, active]) => `
      <rect x="18" y="${y - 22}" width="210" height="38" rx="11" fill="${active ? '#241f3f' : 'none'}" ${active ? 'stroke="#7c5cff" stroke-opacity="0.45"' : ''}/>
      <text x="38" y="${y + 3}" font-family="Segoe UI, sans-serif" font-size="14" fill="${active ? '#ffffff' : '#8b94a7'}">${ico}  ${label}</text>`).join('')}

    <rect x="18" y="726" width="210" height="62" rx="14" fill="#171b22" stroke="#ffffff" stroke-opacity="0.07"/>
    <rect x="30" y="740" width="34" height="34" rx="10" fill="#7c5cff"/>
    <text x="40" y="763" font-family="Segoe UI, sans-serif" font-size="14" font-weight="800" fill="#0b0d10">P</text>
    <text x="74" y="754" font-family="Segoe UI, sans-serif" font-size="12.5" font-weight="600" fill="#eef1f7">ProtoPrism</text>
    <text x="74" y="770" font-family="Segoe UI, sans-serif" font-size="10.5" fill="#8b94a7">Ely.by</text>

    <!-- Заголовок -->
    <text x="286" y="56" font-family="Segoe UI, sans-serif" font-size="26" font-weight="800" fill="#eef1f7">Главная</text>
    <text x="286" y="78" font-family="Segoe UI, sans-serif" font-size="13" fill="#8b94a7">Выберите сборку и нажмите «Играть»</text>
    <rect x="962" y="34" width="140" height="38" rx="11" fill="#171b22" stroke="#ffffff" stroke-opacity="0.12"/>
    <text x="982" y="58" font-family="Segoe UI, sans-serif" font-size="12.5" fill="#cfd6e4">↻ Обновить</text>
    <rect x="1114" y="34" width="132" height="38" rx="11" fill="#6a55f0"/>
    <text x="1134" y="58" font-family="Segoe UI, sans-serif" font-size="12.5" font-weight="600" fill="#ffffff">+ Сборка</text>

    <!-- Hero-карточка -->
    <rect x="282" y="100" width="964" height="272" rx="22" fill="url(#hero)" stroke="#ffffff" stroke-opacity="0.08"/>
    <text x="312" y="138" font-family="Segoe UI, sans-serif" font-size="11" fill="#8b94a7" letter-spacing="1.6">АКТИВНАЯ СБОРКА</text>
    <text x="312" y="182" font-family="Segoe UI, sans-serif" font-size="30" font-weight="800" fill="#ffffff">Sodium+</text>

    ${[['1.21.4', 312, 214, 84], ['FABRIC 0.16.9', 406, 214, 132], ['5 МОДОВ', 548, 214, 92], ['6G ОЗУ', 650, 214, 80]]
      .map(([label, x, y, w]) => `
      <rect x="${x}" y="${y}" width="${w}" height="28" rx="14" fill="#ffffff" fill-opacity="0.06" stroke="#ffffff" stroke-opacity="0.14"/>
      <text x="${x + 14}" y="${y + 19}" font-family="Segoe UI, sans-serif" font-size="11.5" fill="#cfd6e4">${esc(label)}</text>`).join('')}

    <rect x="312" y="286" width="196" height="54" rx="14" fill="url(#play)"/>
    <text x="344" y="320" font-family="Segoe UI, sans-serif" font-size="16" font-weight="800" fill="#04120c">▶  ИГРАТЬ</text>

    <text x="312" y="362" font-family="Segoe UI, sans-serif" font-size="12" fill="#8b94a7">Загрузка ресурсов игры: 2 840 / 3 800</text>
    <rect x="312" y="374" width="560" height="8" rx="4" fill="#ffffff" fill-opacity="0.09"/>
    <rect x="312" y="374" width="412" height="8" rx="4" fill="url(#prog)"/>
    <text x="888" y="382" font-family="Segoe UI, sans-serif" font-size="11.5" fill="#8b94a7">74%</text>

    <!-- Статистика -->
    ${[['34', 'версий', 940, 236], ['3', 'сборки', 1084, 236], ['17', 'модов', 940, 314], ['16 ГБ', 'ОЗУ ПК', 1084, 314]]
      .map(([value, label, x, y]) => `
      <rect x="${x}" y="${y}" width="132" height="62" rx="14" fill="#ffffff" fill-opacity="0.03" stroke="#ffffff" stroke-opacity="0.08"/>
      <text x="${x + 16}" y="${y + 28}" font-family="Segoe UI, sans-serif" font-size="19" font-weight="700" fill="#eef1f7">${esc(value)}</text>
      <text x="${x + 16}" y="${y + 46}" font-family="Segoe UI, sans-serif" font-size="10.5" fill="#8b94a7">${esc(label)}</text>`).join('')}

    <!-- Список сборок -->
    <rect x="282" y="396" width="612" height="212" rx="18" fill="#14181f" stroke="#ffffff" stroke-opacity="0.07"/>
    <text x="306" y="428" font-family="Segoe UI, sans-serif" font-size="14.5" font-weight="700" fill="#eef1f7">Последние сборки</text>
    <text x="806" y="428" font-family="Segoe UI, sans-serif" font-size="11.5" fill="#22d3ee">все сборки →</text>
    ${instances.map((inst, i) => {
      const y = 446 + i * 52;
      return `
      <rect x="302" y="${y}" width="572" height="44" rx="11" fill="${inst.active ? '#241f3f' : '#ffffff'}" fill-opacity="${inst.active ? 1 : 0.02}" stroke="#ffffff" stroke-opacity="${inst.active ? 0.28 : 0.06}"/>
      <rect x="312" y="${y + 6}" width="32" height="32" rx="9" fill="#7c5cff"/>
      <text x="323" y="${y + 28}" font-family="Segoe UI, sans-serif" font-size="12" font-weight="800" fill="#0b0d10">${esc(inst.letter)}</text>
      <text x="356" y="${y + 19}" font-family="Segoe UI, sans-serif" font-size="12.5" font-weight="600" fill="#eef1f7">${esc(inst.name)}</text>
      <text x="356" y="${y + 34}" font-family="Segoe UI, sans-serif" font-size="10.5" fill="#8b94a7">${esc(inst.sub)}</text>
      <text x="842" y="${y + 27}" font-family="Segoe UI, sans-serif" font-size="12" fill="#34d399">▶</text>`;
    }).join('')}

    <!-- Быстрый запуск -->
    <rect x="912" y="396" width="334" height="212" rx="18" fill="#14181f" stroke="#ffffff" stroke-opacity="0.07"/>
    <text x="936" y="428" font-family="Segoe UI, sans-serif" font-size="14.5" font-weight="700" fill="#eef1f7">Быстрый запуск</text>
    <rect x="936" y="444" width="286" height="36" rx="10" fill="#0a0c10" stroke="#ffffff" stroke-opacity="0.12"/>
    <text x="950" y="467" font-family="Segoe UI, sans-serif" font-size="12" fill="#cfd6e4">1.21.5  ▾</text>
    <rect x="936" y="488" width="286" height="36" rx="10" fill="#0a0c10" stroke="#ffffff" stroke-opacity="0.12"/>
    <text x="950" y="511" font-family="Segoe UI, sans-serif" font-size="12" fill="#cfd6e4">Fabric  ▾</text>
    <rect x="936" y="532" width="286" height="38" rx="11" fill="#6a55f0"/>
    <text x="1022" y="557" font-family="Segoe UI, sans-serif" font-size="12.5" font-weight="600" fill="#ffffff">Создать сборку</text>
    <text x="936" y="592" font-family="Segoe UI, sans-serif" font-size="10.5" fill="#8b94a7">Папка minecraft/mods создастся сама</text>

    <!-- Моды -->
    <rect x="282" y="626" width="612" height="168" rx="18" fill="#14181f" stroke="#ffffff" stroke-opacity="0.07"/>
    <text x="306" y="658" font-family="Segoe UI, sans-serif" font-size="14.5" font-weight="700" fill="#eef1f7">Установленные моды</text>
    ${mods.map((mod, i) => {
      const y = 676 + i * 27;
      return `
      <text x="308" y="${y + 12}" font-family="Segoe UI, sans-serif" font-size="11.5" fill="${mod.on ? '#cfd6e4' : '#5f6879'}">✦ ${esc(mod.name)}</text>
      <text x="848" y="${y + 12}" font-family="Segoe UI, sans-serif" font-size="10.5" fill="${mod.on ? '#34d399' : '#8b94a7'}">${mod.on ? 'вкл' : 'выкл'}</text>`;
    }).join('')}

    <!-- Консоль -->
    <rect x="912" y="626" width="334" height="168" rx="18" fill="#07090c" stroke="#ffffff" stroke-opacity="0.08"/>
    <text x="934" y="652" font-family="Consolas, monospace" font-size="10.5" fill="#9fb0c7">[launcher] Проверка Java 21...</text>
    <text x="934" y="672" font-family="Consolas, monospace" font-size="10.5" fill="#9fb0c7">[launcher] Клиент 1.21.4 скачан</text>
    <text x="934" y="692" font-family="Consolas, monospace" font-size="10.5" fill="#7ce3b5">[launcher] Запуск игры...</text>
    <text x="934" y="712" font-family="Consolas, monospace" font-size="10.5" fill="#9fb0c7">Setting user: ProtoPrism</text>
    <text x="934" y="732" font-family="Consolas, monospace" font-size="10.5" fill="#9fb0c7">Backend library: LWJGL</text>
    <text x="934" y="752" font-family="Consolas, monospace" font-size="10.5" fill="#9fb0c7">Sound engine started</text>
    <rect x="934" y="764" width="7" height="12" fill="#22d3ee"/>
  </g>
  <rect x="0.5" y="0.5" width="1279" height="819" rx="18" fill="none" stroke="#ffffff" stroke-opacity="0.10"/>
</svg>`;

fs.mkdirSync(OUT_DIR, { recursive: true });
const svgPath = path.join(OUT_DIR, 'hero-screenshot.svg');
fs.writeFileSync(svgPath, svg);

const rasterizers = [
  ['rsvg-convert', ['-w', '1280', '-h', '820', '-o', OUT_PNG, svgPath]],
  ['convert', ['-background', 'none', '-density', '96', svgPath, '-resize', '1280x820', OUT_PNG]]
];

for (const [bin, args] of rasterizers) {
  try {
    execFileSync(bin, args, { stdio: 'pipe' });
    console.log(`✓ ${OUT_PNG}`);
    break;
  } catch {
    /* пробуем следующий вариант */
  }
}
console.log(`✓ ${svgPath}`);
