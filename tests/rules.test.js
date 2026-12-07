'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  rulesAllow,
  substitute,
  buildJvmArgs,
  buildGameArgs,
  archName,
  osName
} = require('../electron/core/rules');

test('osName/archName нормализуют платформы', () => {
  assert.equal(osName('win32'), 'windows');
  assert.equal(osName('darwin'), 'osx');
  assert.equal(osName('linux'), 'linux');
  assert.equal(archName('x64'), 'x86_64');
  assert.equal(archName('ia32'), 'x86');
});

test('правила без условий разрешают всё', () => {
  assert.equal(rulesAllow(undefined), true);
  assert.equal(rulesAllow([]), true);
});

test('правило allow только для windows не применяется на linux', () => {
  const rules = [{ action: 'allow', os: { name: 'windows' } }];
  assert.equal(rulesAllow(rules, { osName: 'linux', osArch: 'x86_64' }), false);
  assert.equal(rulesAllow(rules, { osName: 'windows', osArch: 'x86_64' }), true);
});

test('правило disallow для osx не блокирует linux', () => {
  const rules = [{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }];
  assert.equal(rulesAllow(rules, { osName: 'linux', osArch: 'x86_64' }), true);
  assert.equal(rulesAllow(rules, { osName: 'osx', osArch: 'arm64' }), false);
});

test('правило os.arch для x86 не применяется на x64', () => {
  const rules = [{ action: 'allow', os: { name: 'windows', arch: 'x86' } }];
  assert.equal(rulesAllow(rules, { osName: 'windows', osArch: 'x64' }), false);
});

test('substitute оставляет неизвестные токены как есть', () => {
  assert.equal(substitute('--username ${auth_player_name}', { auth_player_name: 'Steve' }), '--username Steve');
  assert.equal(substitute('${unknown_token}', {}), '${unknown_token}');
});

test('современные аргументы: jvm с правилами и game', () => {
  const profile = {
    arguments: {
      jvm: [
        { rules: [{ action: 'allow', os: { name: 'osx' } }], value: ['-XstartOnFirstThread'] },
        { rules: [{ action: 'allow', os: { name: 'windows' } }], value: ['-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance_javaw.exe'] },
        '-Djava.library.path=${natives_directory}',
        '-cp',
        '${classpath}'
      ],
      game: [
        '--username', '${auth_player_name}',
        '--version', '${version_name}',
        '--gameDir', '${game_directory}',
        '--assetsDir', '${assets_root}',
        '--assetIndex', '${assets_index_name}',
        { rules: [{ action: 'allow', os: { name: 'windows' } }], value: ['--width', '1280'] }
      ]
    }
  };
  const tokens = {
    natives_directory: '/natives',
    classpath: 'a.jar:b.jar',
    auth_player_name: 'Steve',
    version_name: '1.21.5',
    game_directory: '/game',
    assets_root: '/assets',
    assets_index_name: '19'
  };
  const jvm = buildJvmArgs(profile, tokens, { osName: 'linux', osArch: 'x86_64' });
  assert.ok(jvm.includes('-Djava.library.path=/natives'));
  assert.ok(!jvm.some((a) => a.includes('startOnFirstThread')));

  const winJvm = buildJvmArgs(profile, tokens, { osName: 'windows', osArch: 'x64' });
  assert.ok(winJvm.some((a) => a.includes('HeapDumpPath')));

  const game = buildGameArgs(profile, tokens, { osName: 'linux', osArch: 'x86_64' });
  assert.deepEqual(game.slice(0, 2), ['--username', 'Steve']);
  assert.ok(!game.includes('--width'));
});

test('legacy minecraftArguments разбивается на аргументы', () => {
  const profile = {
    minecraftArguments: '--username ${auth_player_name} --gameDir ${game_directory} --tweakClass net.minecraftforge.fml.common.launcher.FMLTweaker'
  };
  const args = buildGameArgs(profile, { auth_player_name: 'Alex', game_directory: '/g' });
  assert.deepEqual(args.slice(0, 4), ['--username', 'Alex', '--gameDir', '/g']);
  assert.ok(args.includes('net.minecraftforge.fml.common.launcher.FMLTweaker'));
});

test('legacy версия без аргументов получает минимальный набор', () => {
  const jvm = buildJvmArgs({}, { natives_directory: '/n', classpath: 'x.jar', launcher_name: 'L', launcher_version: '1' });
  assert.ok(jvm.includes('-cp'));
  assert.ok(jvm.includes('x.jar'));
});
