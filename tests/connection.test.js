import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { normalizeServerURL } = createRequire(import.meta.url)('../electron/connection.cjs');

test('客户端地址仅接受本机 HTTP 和远程 HTTPS 的根地址', () => {
  assert.equal(normalizeServerURL(' http://127.0.0.1:3001/ '), 'http://127.0.0.1:3001');
  assert.equal(normalizeServerURL('http://localhost:3001'), 'http://localhost:3001');
  assert.equal(normalizeServerURL('http://[::1]:3001'), 'http://[::1]:3001');
  assert.equal(normalizeServerURL('https://server.example:8443'), 'https://server.example:8443');
  for (const value of [null, {}, '', 'localhost:3001', 'http://192.168.1.2:3001',
    'http://localhost.evil.example', 'http://127.0.0.1.evil.example', 'file:///C:/test',
    'javascript:alert(1)', 'https://user:password@server.example', 'https://server.example/api',
    'https://server.example?token=secret', 'https://server.example#token', 'https://' + 'a'.repeat(2048)]) {
    assert.throws(() => normalizeServerURL(value), TypeError);
  }
});
