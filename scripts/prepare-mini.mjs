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
const output = path.join(root, 'release', version, 'miniprogram');
await mkdir(output, { recursive: true });
for (const file of ['app.js', 'app.json', 'app.wxss', 'sitemap.json', 'pages', 'utils', 'voice']) {
  await cp(path.join(root, 'miniprogram', file), path.join(output, file), { recursive: true });
}
const project = await read('miniprogram/project.config.json');
project.appid = appid;
project.description = '拾光待办 ' + version;
await writeFile(path.join(output, 'project.config.json'), JSON.stringify(project, null, 2) + '\n');
await writeFile(path.join(output, 'config.js'), 'module.exports = { API_BASE: ' + JSON.stringify(url.origin) + ' }\n');
console.log('微信开发者工具导入目录', output);
