import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export function getMacPackCommands(argv = [], platform = process.platform) {
  if (platform !== 'darwin') {
    throw new Error('macOS 客户端只能在原生 macOS（darwin）上打包；当前平台：' + platform);
  }
  const architectures = argv.length ? [...argv] : ['--x64', '--arm64'];
  if (architectures.some(arg => !['--x64', '--arm64'].includes(arg)) ||
      new Set(architectures).size !== architectures.length) {
    throw new Error('架构参数只允许 --x64、--arm64，且不能重复；默认构建双架构。');
  }
  return [
    { command: 'npm', args: ['run', 'build'] },
    {
      command: join(root, 'node_modules', '.bin', 'electron-builder'),
      args: ['--mac', ...architectures],
    },
  ];
}

async function main() {
  const commands = getMacPackCommands(process.argv.slice(2));
  for (const { command, args } of commands) {
    await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: root, stdio: 'inherit', shell: false });
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`${command} 失败：${signal ? `信号 ${signal}` : `退出码 ${code}`}`));
      });
    });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
