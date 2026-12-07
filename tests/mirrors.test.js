'use strict';

/**
 * Зеркала и защита от «страницы-заглушки» вместо jar — из-за этого в РФ
 * загрузчик ставился «успешно», но игра падала с «Could not find or load
 * main class ...KnotClient» / «не удаётся найти Fabric Loader».
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const AdmZip = require('adm-zip');

const { mirrorUrl, candidates, BMCLAPI } = require('../electron/core/mirrors');
const { downloadVerified, looksLikeArchive } = require('../electron/core/util');
const { Downloads, mavenUrl } = require('../electron/core/downloads');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pp-mirror-'));
}

function zipBuffer() {
  const zip = new AdmZip();
  zip.addFile('META-INF/MANIFEST.MF', Buffer.from('Manifest-Version: 1.0'));
  zip.addFile('net/fabricmc/loader/impl/launch/knot/KnotClient.class', Buffer.from([0xca, 0xfe, 0xba, 0xbe]));
  return zip.toBuffer();
}

test('mirrorUrl переводит официальные адреса на BMCLAPI', () => {
  assert.equal(
    mirrorUrl('https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar'),
    `${BMCLAPI}/maven/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar`
  );
  assert.equal(
    mirrorUrl('https://libraries.minecraft.net/com/mojang/brigadier/1.0.18/brigadier-1.0.18.jar'),
    `${BMCLAPI}/maven/com/mojang/brigadier/1.0.18/brigadier-1.0.18.jar`
  );
  assert.equal(
    mirrorUrl('https://resources.download.minecraft.net/ab/abcdef'),
    `${BMCLAPI}/assets/ab/abcdef`
  );
  assert.equal(
    mirrorUrl('https://meta.fabricmc.net/v2/versions/loader/1.21.4'),
    `${BMCLAPI}/fabric-meta/v2/versions/loader/1.21.4`
  );
  // Уже зеркальный и незнакомый адрес не дублируются.
  assert.equal(mirrorUrl(`${BMCLAPI}/maven/a.jar`), null);
  assert.equal(mirrorUrl('https://authserver.ely.by/auth/authenticate'), null);
});

test('candidates: сначала официальный адрес, зеркало — запасное', () => {
  const list = candidates('https://piston-meta.mojang.com/v1/packages/x/1.21.4.json');
  assert.equal(list.length, 2);
  assert.ok(list[0].startsWith('https://piston-meta.mojang.com/'));
  assert.ok(list[1].startsWith(BMCLAPI));
});

test('downloadVerified берёт зеркало, если провайдер подсунул HTML с кодом 200', async () => {
  const good = zipBuffer();
  const bad = Buffer.from('<html>Доступ к ресурсу ограничен</html>');
  const sha1 = crypto.createHash('sha1').update(good).digest('hex');
  const hits = [];

  const server = http.createServer((req, res) => {
    hits.push(req.url);
    const body = req.url === '/official' ? bad : good;
    res.writeHead(200, { 'Content-Length': body.length });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const dest = path.join(tmpDir(), 'fabric-loader.jar');
    const result = await downloadVerified([`${base}/official`, `${base}/mirror`], dest, sha1);
    assert.equal(result.url, `${base}/mirror`);
    assert.deepEqual(fs.readFileSync(dest), good);
    assert.deepEqual(hits, ['/official', '/mirror']);
  } finally {
    server.close();
  }
});

test('downloadVerified: если все адреса отдали мусор — понятная ошибка без мусора на диске', async () => {
  const html = Buffer.from('<html>blocked</html>');
  const sha1 = crypto.createHash('sha1').update(zipBuffer()).digest('hex');
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const dest = path.join(tmpDir(), 'asm.jar');
    await assert.rejects(
      () => downloadVerified([`${base}/a`, `${base}/b`], dest, sha1),
      /страница-заглушка|повреждённым/
    );
    assert.equal(fs.existsSync(dest), false, 'битый файл не остаётся в кеше');
  } finally {
    server.close();
  }
});

test('looksLikeArchive отличает zip от HTML', () => {
  const dir = tmpDir();
  const jar = path.join(dir, 'ok.jar');
  const html = path.join(dir, 'bad.jar');
  fs.writeFileSync(jar, zipBuffer());
  fs.writeFileSync(html, '<html>nope</html>');
  assert.equal(looksLikeArchive(jar), true);
  assert.equal(looksLikeArchive(html), false);
});

test('assertArchive удаляет битый jar и объясняет причину', async () => {
  const downloads = new Downloads({ cacheDir: tmpDir(), librariesDir: tmpDir(), assetsDir: tmpDir() });
  const file = path.join(tmpDir(), 'fabric-loader-0.16.9.jar');
  fs.writeFileSync(file, '<html>blocked</html>');
  await assert.rejects(() => downloads.assertArchive(file, 'net/fabricmc/fabric-loader'), /повреждённым/);
  assert.equal(fs.existsSync(file), false);
});

test('mavenUrl отправляет Fabric/Quilt/NeoForge в их maven', () => {
  assert.ok(mavenUrl({ name: 'net.fabricmc:intermediary:1.21.4' }).startsWith('https://maven.fabricmc.net/'));
  assert.ok(mavenUrl({ name: 'org.quiltmc:quilt-loader:0.24.0' }).startsWith('https://maven.quiltmc.org/'));
  assert.ok(mavenUrl({ name: 'net.neoforged:neoforge:21.1.0' }).startsWith('https://maven.neoforged.net/'));
});
