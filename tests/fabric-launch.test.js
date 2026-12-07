'use strict';

/**
 * Сквозной сценарий жалобы «игра не запускается, не удаётся найти Fabric
 * Loader»: провайдер отдаёт вместо файлов страницу-заглушку с кодом 200.
 * Лаунчер должен сам перейти на зеркало и собрать рабочий classpath.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

const { Launcher } = require('../electron/core/launcher');

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

function jar(tag) {
  const zip = new AdmZip();
  zip.addFile(`${tag}.txt`, Buffer.from(tag));
  return zip.toBuffer();
}

test('если официальные адреса отдают заглушку, запуск идёт через зеркало', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-block-'));
  const clientJar = jar('client');
  const loaderJar = jar('fabric-loader');
  const intermediaryJar = jar('intermediary');
  const asmJar = jar('asm');
  const blocked = Buffer.from('<html>Доступ к ресурсу ограничен провайдером</html>');

  const hits = [];
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    hits.push(url);

    // «Официальный» сервер: всё, что просят напрямую, подменяется заглушкой.
    if (url.startsWith('/official/')) {
      res.writeHead(200, { 'Content-Length': blocked.length });
      res.end(blocked);
      return;
    }

    // «Зеркало»: настоящие файлы.
    const map = {
      '/mirror/client.jar': clientJar,
      '/mirror/maven/org/ow2/asm/asm/9.7.1/asm-9.7.1.jar': asmJar,
      '/mirror/maven/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar': loaderJar,
      '/mirror/maven/net/fabricmc/intermediary/1.21.4/intermediary-1.21.4.jar': intermediaryJar,
      '/mirror/maven/org/ow2/asm/asm/9.7.1/asm-9.7.1.jar': asmJar
    };
    const data = map[url];

    if (!data) {
      res.writeHead(404);
      res.end('no');
      return;
    }
    res.writeHead(200, { 'Content-Length': data.length });
    res.end(data);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const dirs = {
    cache: path.join(base, 'cache'),
    libraries: path.join(base, 'libraries'),
    assets: path.join(base, 'assets')
  };

  // Родительская ванильная версия — локально.
  fs.mkdirSync(path.join(dirs.cache, 'versions', '1.21.4'), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', '1.21.4', '1.21.4.json'), JSON.stringify({
    id: '1.21.4',
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    javaVersion: { majorVersion: 21 },
    downloads: { client: { url: 'https://piston-data.mojang.com/client.jar', sha1: sha1(clientJar) } },
    libraries: [
      {
        name: 'org.ow2.asm:asm:9.7.1',
        downloads: {
          artifact: {
            path: 'org/ow2/asm/asm/9.7.1/asm-9.7.1.jar',
            url: 'https://libraries.minecraft.net/org/ow2/asm/asm/9.7.1/asm-9.7.1.jar',
            sha1: sha1(asmJar)
          }
        }
      }
    ],
    arguments: {
      game: ['--username', '${auth_player_name}', '--gameDir', '${game_directory}'],
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}']
    }
  }));

  // Профиль Fabric: записи без downloads, как в настоящем ответе meta.fabricmc.net.
  const id = 'fabric-loader-0.16.9-1.21.4';
  fs.mkdirSync(path.join(dirs.cache, 'versions', id), { recursive: true });
  fs.writeFileSync(path.join(dirs.cache, 'versions', id, `${id}.json`), JSON.stringify({
    id,
    inheritsFrom: '1.21.4',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    arguments: { game: [], jvm: ['-DFabricMcEmu= net.minecraft.client.main.Main '] },
    libraries: [
      { name: 'org.ow2.asm:asm:9.7.1', url: 'https://maven.fabricmc.net/', sha1: sha1(asmJar) },
      { name: 'net.fabricmc:intermediary:1.21.4', url: 'https://maven.fabricmc.net/' },
      { name: 'net.fabricmc:fabric-loader:0.16.9', url: 'https://maven.fabricmc.net/' }
    ]
  }));

  // Все официальные домены и их зеркала ведут на локальный сервер.
  const fetchImpl = (target, options) => {
    const url = String(target);
    let pathname = '/';
    let host = '';
    try {
      const parsed = new URL(url);
      pathname = parsed.pathname;
      host = parsed.host;
    } catch {
      return Promise.reject(new Error('плохой адрес: ' + url));
    }
    const local = host === 'bmclapi2.bangbang93.com'
      ? `${origin}/mirror${pathname}`
      : `${origin}/official${pathname}`;
    return fetch(local, options);
  };

  const launcher = new Launcher({ dirs, fetchImpl });
  launcher.versions.fetchManifest = async () => ({ latest: {}, versions: [] });

  const prepared = await launcher.prepare({
    versionRef: id,
    instance: { gameDir: path.join(base, 'minecraft'), memory: { min: '1G', max: '2G' } },
    account: { username: 'Steve', uuid: 'u', accessToken: '0', mode: 'offline' },
    settings: { javaPath: '/fake/java' }
  });
  server.close();

  // Класс загрузчика на месте, файлы — настоящие jar.
  const classpath = prepared.classpath;
  assert.ok(classpath.some((f) => f.includes('fabric-loader-0.16.9.jar')), 'jar загрузчика в classpath');
  assert.ok(classpath.some((f) => f.includes('intermediary-1.21.4.jar')), 'intermediary скачан');
  for (const file of classpath) {
    const buf = fs.readFileSync(file).subarray(0, 2);
    assert.equal(buf.toString('latin1'), 'PK', `${path.basename(file)} — настоящий архив`);
  }
  assert.equal(prepared.profile.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');

  // Официальные адреса пробовались первыми, затем зеркала.
  const officialFirst = hits.findIndex((u) => u.startsWith('/official/'));
  const mirrorAfter = hits.findIndex((u) => u.startsWith('/mirror/'));
  assert.ok(officialFirst === 0, 'сначала официальный источник');
  assert.ok(mirrorAfter > officialFirst, 'зеркало подключается как запасное');
});
