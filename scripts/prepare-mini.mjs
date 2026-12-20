import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'));
const { appid, apiBase } = await read('miniprogram.local.json');
if (!/^wx[a-f0-9]{16}$/i.test(appid)) throw new Error('请在 miniprogram.local.json 填写真实小程序 AppID');
const url = new URL(apiBase);
if (url.protocol !== 'https:' || url.origin !== apiBase || /(^|\.)example\.com$/i.test(url.hostname)) {
  throw new Error('请填写实际 HTTPS 服务地址，不含路径或末尾斜杠');
}
const { version } = await read('package.json');
const textOnly = process.argv.includes('--without-voice');
const output = path.join(root, 'release', version, textOnly ? 'miniprogram-text' : 'miniprogram');
await mkdir(output, { recursive: true });
for (const file of ['app.js', 'app.json', 'app.wxss', 'sitemap.json', 'pages', 'utils', 'voice']) {
  if (textOnly && file === 'voice') continue;
  await cp(path.join(root, 'miniprogram', file), path.join(output, file), { recursive: true });
}
if (textOnly) {
  const config = await read('miniprogram/app.json');
  config.subPackages = config.subPackages.filter(entry => entry.root !== 'voice');
  if (!config.subPackages.length) delete config.subPackages;
  delete config.permission['scope.record'];
  if (!Object.keys(config.permission).length) delete config.permission;
  await writeFile(path.join(output, 'app.json'), JSON.stringify(config, null, 2) + '\n');
  for (const page of ['tasks', 'assistant']) {
    const file = path.join(output, 'pages', page, page + '.wxml');
    const template = await readFile(file, 'utf8');
    await writeFile(file, template.replace(/^.*bindtap="voice".*$/m, '')
      .replace('输入内容或从首页带入语音转写', '输入内容，也可使用键盘听写'));
  }
}
const project = await read('miniprogram/project.config.json');
project.appid = appid;
project.description = '拾光待办 ' + version;
await writeFile(path.join(output, 'project.config.json'), JSON.stringify(project, null, 2) + '\n');
await writeFile(path.join(output, 'config.js'), 'module.exports = { API_BASE: ' + JSON.stringify(url.origin) + ' }\n');
console.log('微信开发者工具导入目录', output);
