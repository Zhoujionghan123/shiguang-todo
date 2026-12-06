import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

// Launcher icons, splash screens and the Gradle wrapper jar are unmodified Capacitor template files,
// so they are restored from the installed CLI instead of being kept in the repository.
const root = fileURLToPath(new URL('..', import.meta.url));
const templates = { android: 'android-template.tar.gz', ios: 'ios-spm-template.tar.gz' };

function* entries(archive) {
  const data = gunzipSync(readFileSync(archive));
  let longName = null;
  for (let offset = 0; offset + 512 <= data.length;) {
    const header = data.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const text = (start, length) => header.toString('utf8', start, start + length).replace(/\0[\s\S]*$/, '');
    const size = parseInt(text(124, 12).trim() || '0', 8);
    const type = text(156, 1) || '0';
    const body = data.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = body.toString('utf8').replace(/\0[\s\S]*$/, ''); continue; }
    const ustar = header.toString('latin1', 257, 263) === 'ustar\0';
    const name = longName ?? (ustar && text(345, 155) ? `${text(345, 155)}/${text(0, 100)}` : text(0, 100));
    longName = null;
    if (type === '0') yield [name.replace(/^\.\//, ''), body];
  }
}

const only = process.argv.slice(2);
let restored = 0;
for (const [platform, file] of Object.entries(templates)) {
  const project = join(root, platform);
  if ((only.length && !only.includes(platform)) || !existsSync(project)) continue;
  for (const [name, body] of entries(join(root, 'node_modules/@capacitor/cli/assets', file))) {
    const target = join(project, name);
    if (!/\.(png|jar)$/.test(name) || existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
    restored++;
  }
}
if (restored) console.log(`已从 Capacitor 模板补齐 ${restored} 个图标、启动图或 Gradle Wrapper 文件。`);
