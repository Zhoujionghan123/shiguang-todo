import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const modulesRoot = join(root, 'node_modules');
const runtimePackages = ['express', 'cookie-parser', 'mysql2', 'bcryptjs', 'dotenv'];
const rootRequire = createRequire(join(root, 'package.json'));

class PackError extends Error {}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function resolvePackage(name, localRequire) {
  try {
    const manifestPath = localRequire.resolve(`${name}/package.json`);
    const manifest = await readJson(manifestPath);
    if (manifest.name === name) return { directory: dirname(manifestPath), manifest };
  } catch (error) {
    if (!['ERR_PACKAGE_PATH_NOT_EXPORTED', 'MODULE_NOT_FOUND'].includes(error.code)) throw error;
  }
  // Entry-only exports may resolve beneath a nested CommonJS manifest.
  let directory = dirname(localRequire.resolve(name));
  while (true) {
    try {
      const manifest = await readJson(join(directory, 'package.json'));
      if (manifest.name === name) return { directory, manifest };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const parent = dirname(directory);
    if (parent === directory) throw new PackError(`无法定位运行依赖：${name}`);
    directory = parent;
  }
}

function excludeSecrets(path) {
  const name = basename(path).toLowerCase();
  return name !== '.env' && !name.startsWith('.env.') && name !== 'mysql.env' && name !== 'server-config.json';
}

async function packServer() {
  const project = await readJson(join(root, 'package.json'));
  if (!/^\d+\.\d+\.\d+$/.test(project.version)) throw new PackError('项目版本号无效。');
  const output = join(root, 'release', project.version, 'server');
  try {
    if (!(await stat(join(root, 'dist', 'index.html'))).isFile()) throw new Error();
  } catch {
    throw new PackError('缺少完整前端构建，请先执行 npm run build，再执行 npm run pack:server。');
  }

  // Resolve first and preserve dependency paths for hoisted and nested versions.
  const packages = new Map();
  async function collect(name, localRequire) {
    const item = await resolvePackage(name, localRequire);
    const packagePath = relative(modulesRoot, item.directory);
    if (!packagePath || packagePath === '..' || packagePath.startsWith(`..${sep}`) || isAbsolute(packagePath)) {
      throw new PackError(`运行依赖必须安装在项目 node_modules 中：${name}`);
    }
    if (packages.has(item.directory)) return packages.get(item.directory);
    item.packagePath = packagePath;
    packages.set(item.directory, item);
    const packageRequire = createRequire(join(item.directory, 'package.json'));
    for (const dependency of Object.keys(item.manifest.dependencies || {})) {
      await collect(dependency, packageRequire);
    }
    return item;
  }
  const dependencies = {};
  for (const name of runtimePackages) {
    dependencies[name] = (await collect(name, rootRequire)).manifest.version;
  }

  await mkdir(dirname(output), { recursive: true });
  try {
    // Never overwrite a previous distribution that may hold user configuration.
    await mkdir(output);
  } catch (error) {
    if (error.code === 'EEXIST') throw new PackError('服务端分发目录已存在，请先将旧目录移走后重新打包。');
    throw error;
  }
  for (const directory of ['server', 'dist', 'docs']) {
    await cp(join(root, directory), join(output, directory), {
      recursive: true,
      dereference: true,
      filter: excludeSecrets,
    });
  }
  for (const { directory, packagePath } of packages.values()) {
    const destination = resolve(output, 'node_modules', packagePath);
    await mkdir(dirname(destination), { recursive: true });
    await cp(directory, destination, {
      recursive: true,
      dereference: true,
      // Nested dependencies are copied separately, never bundled wholesale.
      filter: (path) => excludeSecrets(path) && basename(path).toLowerCase() !== 'node_modules',
    });
  }
  const manifest = {
    name: 'shiguang-todo-server',
    version: project.version,
    private: true,
    license: project.license,
    type: 'module',
    scripts: { start: 'node server/index.js', 'init:db': 'node server/init-db.js' },
    dependencies,
  };
  await writeFile(join(output, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await mkdir(join(output, 'scripts'));
  await cp(join(root, 'scripts', 'deploy-server.ps1'), join(output, 'scripts', 'deploy-server.ps1'));
  for (const file of ['启动拾光服务.cmd', '一键部署拾光服务.cmd', '配置MySQL.cmd', '初始化数据库.cmd', 'server-config.example.json', 'README.md', 'LICENSE']) {
    await cp(join(root, file), join(output, file));
  }
  console.log(`服务端分发已生成：release/${project.version}/server（${packages.size} 个运行依赖包，不含环境凭证）。`);
}

packServer().catch((error) => {
  console.error(error instanceof PackError ? error.message : '服务端打包失败，请检查本地运行依赖、构建文件和目录权限。');
  process.exitCode = 1;
});
