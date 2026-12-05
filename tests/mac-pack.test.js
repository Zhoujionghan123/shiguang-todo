import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMacPackCommands } from '../scripts/pack-mac.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

test('Mac 打包首先拒绝 Windows/Linux，非法参数不能绕过平台检查', () => {
  for (const platform of ['win32', 'linux']) {
    assert.throws(() => getMacPackCommands([], platform), /原生 macOS（darwin）/);
    assert.throws(() => getMacPackCommands(['--invalid'], platform), /原生 macOS（darwin）/);
  }
});

test('非 Mac 实际入口离线退出，不执行构建或打包', { skip: process.platform === 'darwin' }, () => {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'pack-mac.mjs')], {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /原生 macOS（darwin）/);
});

test('默认双架构与单架构命令：先 build，再使用本地 electron-builder，不复用 Windows electronDist', () => {
  for (const argv of [[], ['--x64'], ['--arm64'], ['--x64', '--arm64']]) {
    const commands = getMacPackCommands(argv, 'darwin');
    assert.deepEqual(commands, [
      { command: 'npm', args: ['run', 'build'] },
      {
        command: join(root, 'node_modules', '.bin', 'electron-builder'),
        args: ['--mac', ...(argv.length ? argv : ['--x64', '--arm64'])],
      },
    ]);
    assert.ok(!JSON.stringify(commands).includes('electronDist'));
  }
});

test('架构参数拒绝未知值、重复值与 shell/配置注入', () => {
  for (const argv of [
    ['x64'], ['--ia32'], ['--universal'], ['--x64', '--x64'],
    ['--arm64', '--arm64'], ['--x64; npm install'],
    ['--x64', '--config.electronDist=node_modules/electron/dist'],
  ]) {
    assert.throws(() => getMacPackCommands(argv, 'darwin'), /架构参数只允许/);
  }
});

test('打包入口保持 spawn 参数数组与禁用 shell', async () => {
  const source = await readFile(join(root, 'scripts', 'pack-mac.mjs'), 'utf8');
  assert.match(source, /spawn\(command, args, \{ cwd: root, stdio: 'inherit', shell: false \}\)/);
});

test('Mac 三个 npm 入口与旧 Windows 入口兼容', () => {
  assert.equal(project.scripts['pack:mac'], 'node scripts/pack-mac.mjs');
  assert.equal(project.scripts['pack:mac:x64'], 'node scripts/pack-mac.mjs --x64');
  assert.equal(project.scripts['pack:mac:arm64'], 'node scripts/pack-mac.mjs --arm64');
  assert.equal(project.scripts['pack:win'], 'npm run build && electron-builder --win zip --config.electronDist=node_modules/electron/dist');
  for (const [name, argv] of [['pack:mac', []], ['pack:mac:x64', ['--x64']], ['pack:mac:arm64', ['--arm64']]]) {
    assert.deepEqual(project.scripts[name].split(' ').slice(2), argv);
    assert.deepEqual(getMacPackCommands(argv, 'darwin')[1].args, ['--mac', ...(argv.length ? argv : ['--x64', '--arm64'])]);
  }
});

test('Mac 使用 dmg/zip、平台与架构隔离命名、生产力分类及现有矢量图标，无签名/公证覆盖', () => {
  assert.deepEqual(project.build.mac, {
    target: ['dmg', 'zip'],
    artifactName: '${productName} ${version} macOS ${arch} 客户端.${ext}',
    category: 'public.app-category.productivity',
    icon: 'public/favicon.svg',
  });
  assert.equal(project.build.electronDist, undefined);
  const artifact = (arch, ext) => project.build.mac.artifactName.replace('${arch}', arch).replace('${ext}', ext);
  const names = ['x64', 'arm64'].flatMap(arch => ['dmg', 'zip'].map(ext => artifact(arch, ext)));
  assert.equal(new Set(names).size, 4);
  assert.deepEqual(project.build.win, {
    target: ['zip'],
    artifactName: '${productName} ${version} 客户端.${ext}',
    icon: 'public/icon.png',
  });
});

test('保留薄客户端白名单和排除项，Mac 不覆盖 files 或携带服务端/依赖/完整前端', () => {
  assert.deepEqual(project.build.files, [
    'electron/**/*',
    'dist/icon.png',
    'package.json',
    '!server/**/*',
    '!node_modules/**/*',
    '!**/node_modules/**/*',
    '!dist/!(icon.png){,/**/*}',
  ]);
  assert.equal(project.build.mac.files, undefined);
});
