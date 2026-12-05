import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { loadServerConfig, validateNetworkConfig } from '../server/config.js';
import { startServer } from '../server/index.js';

function send(base, { method = 'GET', path = '/api/health', headers = {} } = {}) {
  const url = new URL(path, base);
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = request(url, { method, headers, rejectUnauthorized: false }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    outgoing.on('error', reject);
    outgoing.end(method === 'GET' ? undefined : '{}');
  });
}

const json = { 'Content-Type': 'application/json' };

async function withServer(options, run) {
  const service = await startServer({ port: 0, ...options });
  try {
    await run(service.server.address().port);
  } finally {
    await new Promise(resolve => service.server.close(resolve));
    await service.pool.end();
  }
}

test('网络配置：默认仅本机，远程监听必须声明访问主机，拒绝不安全的代理信任', () => {
  assert.deepEqual(validateNetworkConfig(), { host: '127.0.0.1', allowedHosts: [], trustProxy: false, tls: null });
  assert.deepEqual(validateNetworkConfig({
    host: '0.0.0.0',
    allowedHosts: ' Todo.Example.com, 192.168.1.20,[fe80::1]',
    trustProxy: 'loopback, 10.0.0.0/8',
    tls: { certFile: ' cert.pem ', keyFile: 'key.pem' },
  }), {
    host: '0.0.0.0',
    allowedHosts: ['todo.example.com', '192.168.1.20', 'fe80::1'],
    trustProxy: 'loopback,10.0.0.0/8',
    tls: { certFile: 'cert.pem', keyFile: 'key.pem' },
  });
  for (const invalid of [
    { host: '0.0.0.0' }, { host: 'localhost' }, { allowedHosts: ['https://todo.example.com'] },
    { allowedHosts: ['todo.example.com:3001'] }, { allowedHosts: ['*'] }, { trustProxy: true },
    { trustProxy: 2 }, { trustProxy: '10.0.0.0/33' }, { tls: { certFile: 'cert.pem' } }, [],
  ]) {
    assert.throws(() => validateNetworkConfig(invalid), Error, JSON.stringify(invalid));
  }
});

test('环境变量可配置远程访问，未设置时保持本机默认值', () => {
  const root = pathToFileURL(mkdtempSync(join(tmpdir(), 'shiguang-config-')) + '/');
  try {
    assert.deepEqual(loadServerConfig(root, {}).network, validateNetworkConfig());
    assert.deepEqual(loadServerConfig(root, {
      LISTEN_HOST: '0.0.0.0', ALLOWED_HOSTS: 'todo.example.com', TRUST_PROXY: 'uniquelocal',
      TLS_CERT_FILE: '/certs/fullchain.pem', TLS_KEY_FILE: '/certs/privkey.pem',
    }).network, {
      host: '0.0.0.0', allowedHosts: ['todo.example.com'], trustProxy: 'uniquelocal',
      tls: { certFile: '/certs/fullchain.pem', keyFile: '/certs/privkey.pem' },
    });
    assert.equal(loadServerConfig(root, { TRUST_PROXY: 'false' }).network.trustProxy, false);
    assert.throws(() => loadServerConfig(root, { LISTEN_HOST: '0.0.0.0' }), /allowedHosts/);
  } finally {
    rmSync(new URL(root), { recursive: true, force: true });
  }
});

test('远程 HTTP：仅接受已声明主机，同源写请求有效，明文连接不设置 Secure', async () => {
  await assert.rejects(startServer({ port: 0, host: '0.0.0.0' }), /allowedHosts/);
  await withServer({ allowedHosts: ['todo.example.com', '192.168.1.20'] }, async port => {
    const base = `http://127.0.0.1:${port}`;
    for (const host of [`todo.example.com:${port}`, `192.168.1.20:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
      assert.equal((await send(base, { headers: { Host: host } })).status, 200, host);
    }
    for (const host of [`evil.example:${port}`, `todo.example.com.evil.example:${port}`, 'todo.example.com@evil']) {
      assert.equal((await send(base, { headers: { Host: host } })).status, 403, host);
    }
    const remote = `todo.example.com:${port}`;
    const logout = await send(base, {
      method: 'POST', path: '/api/auth/logout',
      headers: { ...json, Host: remote, Origin: `http://${remote}` },
    });
    assert.equal(logout.status, 200);
    assert.doesNotMatch(logout.headers['set-cookie'].join(';'), /Secure/i);
    const crossSite = await send(base, {
      method: 'POST', path: '/api/auth/logout',
      headers: { ...json, Host: remote, Origin: `http://192.168.1.20:${port}` },
    });
    assert.equal(crossSite.status, 403);
  });
});

test('反向代理：仅信任配置的代理转发头，HTTPS 代理下会话 Cookie 带 Secure', async () => {
  const forwarded = {
    ...json, 'X-Forwarded-Host': 'todo.example.com', 'X-Forwarded-Proto': 'https', Origin: 'https://todo.example.com',
  };
  await withServer({ allowedHosts: ['todo.example.com'], trustProxy: 'loopback' }, async port => {
    const response = await send(`http://127.0.0.1:${port}`, {
      method: 'POST', path: '/api/auth/logout', headers: { ...forwarded, Host: `127.0.0.1:${port}` },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers['set-cookie'].join(';'), /Secure/i);
  });
  await withServer({ allowedHosts: ['todo.example.com'] }, async port => {
    const response = await send(`http://127.0.0.1:${port}`, {
      method: 'POST', path: '/api/auth/logout', headers: { ...forwarded, Host: `127.0.0.1:${port}` },
    });
    assert.equal(response.status, 403);
  });
});

test('原生 HTTPS：使用配置的证书监听，健康检查与 Secure Cookie 有效', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'shiguang-tls-'));
  const certFile = join(directory, 'cert.pem');
  const keyFile = join(directory, 'key.pem');
  try {
    try {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=todo.example.com',
        '-keyout', keyFile, '-out', certFile], { stdio: 'ignore' });
    } catch {
      t.skip('未找到 openssl，跳过 HTTPS 证书测试');
      return;
    }
    await assert.rejects(startServer({ port: 0, tls: { certFile: join(directory, 'missing.pem'), keyFile } }), /TLS/);
    await withServer({ allowedHosts: ['todo.example.com'], tls: { certFile, keyFile } }, async port => {
      const base = `https://127.0.0.1:${port}`;
      const health = await send(base, { headers: { Host: `todo.example.com:${port}` } });
      assert.deepEqual(JSON.parse(health.body), { ok: true, service: 'shiguang-todo', apiVersion: 1 });
      const logout = await send(base, {
        method: 'POST', path: '/api/auth/logout',
        headers: { ...json, Host: `todo.example.com:${port}`, Origin: `https://todo.example.com:${port}` },
      });
      assert.equal(logout.status, 200);
      assert.match(logout.headers['set-cookie'].join(';'), /Secure/i);
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
