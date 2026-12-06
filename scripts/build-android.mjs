import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const release = process.argv.includes('--release');
const windows = process.platform === 'win32';

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (Number(process.versions.node.split('.')[0]) < 24) fail(`Capacitor 9 需要 Node.js 24 或更高版本，当前为 ${process.version}。`);
for (const name of ['JAVA_HOME', 'ANDROID_HOME']) {
  if (!process.env[name] || !existsSync(process.env[name])) fail(`请先设置 ${name}（JDK 21 与 Android SDK 的安装目录），详见 docs/mobile-and-miniprogram.md。`);
}

function run(command, args, cwd = root) {
  // Windows batch shims (npm, npx, gradlew) only run through cmd; all arguments here are fixed literals.
  const [file, list] = windows ? ['cmd.exe', ['/d', '/s', '/c', [command, ...args].join(' ')]] : [command, args];
  const result = spawnSync(file, list, { cwd, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('node', ['scripts/restore-native-assets.mjs', 'android']);
run('npm', ['run', 'build']);
run('npx', ['cap', 'sync', 'android']);
run(windows ? 'gradlew.bat' : './gradlew', [release ? 'assembleRelease' : 'assembleDebug'], fileURLToPath(new URL('../android/', import.meta.url)));
console.log(`安装包位于 android/app/build/outputs/apk/${release ? 'release' : 'debug'}/`);
