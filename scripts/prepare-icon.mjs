import { readFile, writeFile } from 'node:fs/promises';

const source = new URL('../public/icon.png.base64', import.meta.url);
const target = new URL('../public/icon.png', import.meta.url);
await writeFile(target, Buffer.from(await readFile(source, 'utf8'), 'base64'));
