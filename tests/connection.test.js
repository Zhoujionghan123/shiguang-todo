import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { normalizeServerURL, connectionFailureMessage } = createRequire(import.meta.url)('../electron/connection.cjs');

test('客户端地址接受本机与远程的 HTTP、HTTPS 根地址', () => {
  assert.equal(normalizeServerURL(' http://127.0.0.1:3001/ '), 'http://127.0.0.1:3001');
  assert.equal(normalizeServerURL('http://localhost:3001'), 'http://localhost:3001');
  assert.equal(normalizeServerURL('http://[::1]:3001'), 'http://[::1]:3001');
  assert.equal(normalizeServerURL('http://192.168.1.2:3001'), 'http://192.168.1.2:3001');
  assert.equal(normalizeServerURL('HTTPS://Server.Example:443/'), 'https://server.example');
  assert.equal(normalizeServerURL('https://server.example:8443'), 'https://server.example:8443');
  for (const value of [null, {}, '', 'localhost:3001', 'ftp://server.example', 'file:///C:/test',
    'javascript:alert(1)', 'https://user:password@server.example', 'https://server.example/api',
    'https://server.example?token=secret', 'https://server.example#token', 'https://' + 'a'.repeat(2048)]) {
    assert.throws(() => normalizeServerURL(value), TypeError);
  }
});

test('连接失败按原因给出可操作提示，且不绕过证书校验', () => {
  assert.match(connectionFailureMessage(new Error('net::ERR_CERT_AUTHORITY_INVALID')), /证书/);
  assert.match(connectionFailureMessage(new Error('net::ERR_CERT_COMMON_NAME_INVALID')), /证书/);
  assert.match(connectionFailureMessage(new Error('net::ERR_SSL_PROTOCOL_ERROR')), /HTTPS/);
  assert.match(connectionFailureMessage(new Error('redirect mode is set to error')), /跳转/);
  assert.match(connectionFailureMessage(new Error('net::ERR_NAME_NOT_RESOLVED')), /域名/);
  assert.match(connectionFailureMessage(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), /超时/);
  assert.match(connectionFailureMessage(new Error('net::ERR_CONNECTION_REFUSED')), /防火墙/);
});
