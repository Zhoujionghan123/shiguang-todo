import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Server } from 'node:net';
import { request as httpRequest } from 'node:http';
import { startContainerServer, startServer } from '../server/index.js';

const { load } = createRequire(import.meta.url)('js-yaml');
const root = new URL('../', import.meta.url);

test('Docker 配置：版本一致、非 root、仅本机端口、数据库持久化与空密码拒绝', async () => {
  const compose = load(await fs.readFile(new URL('compose.yaml', root), 'utf8'));
  const dockerfile = await fs.readFile(new URL('Dockerfile', root), 'utf8');
  const project = JSON.parse(await fs.readFile(new URL('package.json', root), 'utf8'));
  const example = await fs.readFile(new URL('.env.docker.example', root), 'utf8');
  assert.equal(compose.services.app.image, `shiguang-todo:${project.version}`);
  assert.ok(dockerfile.includes(`org.opencontainers.image.version="${project.version}"`));
  assert.match(dockerfile, /FROM node:22-bookworm-slim AS build/);
  assert.match(dockerfile, /npm ci --ignore-scripts/);
  assert.match(dockerfile, /npm run build && npm run pack:server/);
  assert.match(dockerfile, /COPY docs \.\/docs/);
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /HEALTHCHECK/);
  assert.match(dockerfile, /CMD \["node", "server\/index.js", "--container"\]/);
  assert.deepEqual(compose.services.app.ports, ['127.0.0.1:${APP_PORT:-3001}:3001']);
  assert.equal(compose.services.mysql.ports, undefined);
  assert.equal(compose.services.mysql.image, 'mysql:8.4');
  assert.equal(compose.services.app.depends_on.mysql.condition, 'service_healthy');
  assert.deepEqual(compose.services.mysql.volumes, ['mysql_data:/var/lib/mysql']);
  assert.ok(Object.hasOwn(compose.volumes, 'mysql_data'));
  assert.equal(compose.services.app.environment.DB_USER, compose.services.mysql.environment.MYSQL_USER);
  assert.notEqual(compose.services.app.environment.DB_USER, 'root');
  assert.equal(compose.services.app.environment.DB_PASSWORD, compose.services.mysql.environment.MYSQL_PASSWORD);
  assert.match(compose.services.app.environment.DB_PASSWORD, /^\$\{MYSQL_PASSWORD:\?/);
  assert.match(compose.services.mysql.environment.MYSQL_ROOT_PASSWORD, /^\$\{MYSQL_ROOT_PASSWORD:\?/);
  assert.equal(compose.services.app.environment.MYSQL_ROOT_PASSWORD, undefined);
  assert.equal(compose.services.app.read_only, true);
  assert.deepEqual(compose.services.app.cap_drop, ['ALL']);
  assert.deepEqual(compose.services.app.security_opt, ['no-new-privileges:true']);
  assert.match(compose.services.mysql.healthcheck.test[1], /\$\$\{MYSQL_ROOT_PASSWORD\}/);
  assert.match(example, /^MYSQL_ROOT_PASSWORD=$/m);
  assert.match(example, /^MYSQL_PASSWORD=$/m);
});

test('Docker 构建上下文只包含公开构建源文件，不包含配置或生成目录', async () => {
  const lines = (await fs.readFile(new URL('.dockerignore', root), 'utf8')).trim().split('\n');
  assert.equal(lines[0], '**');
  for (const secret of ['.env', '.env.docker', 'server-config.json', 'node_modules/', 'release/', '.git/']) {
    assert.ok(!lines.includes(`!${secret}`));
  }
  for (const source of ['package-lock.json', 'public/icon.png.base64', 'docs/images/*.png', 'server/schema.sql', 'scripts/pack-server.mjs']) {
    assert.ok(lines.includes(`!${source}`));
  }
});

test('容器入口选择容器接口，原生入口仍只监听本机，映射端口的同源请求有效', async () => {
  const nativeListen = Server.prototype.listen;
  const selectedHosts = [];
  let backend;
  // Keep this host-side test on loopback even when exercising the container interface choice.
  Server.prototype.listen = function (...args) {
    selectedHosts.push(args[1]);
    args[1] = '127.0.0.1';
    return nativeListen.apply(this, args);
  };
  try {
    await assert.rejects(startServer({ port: 0, host: '0.0.0.0' }), /127\.0\.0\.1/);
    backend = await startContainerServer({ port: 0 });
    assert.deepEqual(selectedHosts, ['0.0.0.0']);
    assert.equal(backend.server.address().address, '127.0.0.1');
    const url = `http://127.0.0.1:${backend.server.address().port}`;
    const health = await fetch(`${url}/api/health`);
    assert.deepEqual(await health.json(), { ok: true, service: 'shiguang-todo', apiVersion: 1 });
    for (const [origin, expected] of [['http://127.0.0.1:4001', 200], ['https://example.com', 403]]) {
      const status = await new Promise((resolve, reject) => {
        const request = httpRequest(`${url}/api/auth/logout`, {
          method: 'POST',
          headers: { Host: '127.0.0.1:4001', Origin: origin, 'Content-Type': 'application/json' },
        }, response => {
          response.resume();
          response.once('end', () => resolve(response.statusCode));
          response.once('error', reject);
        });
        request.once('error', reject);
        request.end('{}');
      });
      assert.equal(status, expected);
    }
  } finally {
    Server.prototype.listen = nativeListen;
    if (backend) {
      await new Promise(resolve => backend.server.close(resolve));
      await backend.pool.end();
    }
  }
});
