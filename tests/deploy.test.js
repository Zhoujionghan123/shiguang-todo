import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { loadServerConfig, validateServerConfig } from '../server/config.js';
import { initializeDatabase } from '../server/init-db.js';
import { createDatabasePool, DATABASE_NAME } from '../server/db.js';

const example = {
  mysql: { host: '127.0.0.1', port: 3306, database: 'shiguang_todo', user: 'root', password: '' },
  port: 3001,
  network: { host: '127.0.0.1', allowedHosts: [], trustProxy: false, tls: null },
  wechat: null,
};

test('示例配置与默认配置一致，旧配置缺少 network 时按仅本机处理', async () => {
  const file = JSON.parse(await fs.readFile(new URL('../server-config.example.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateServerConfig(file), example);
  const { network, ...legacy } = example;
  assert.deepEqual(validateServerConfig(legacy).network, network);
});

test('部署配置：严格端口和库名，密码特殊字符不被改写', () => {
  const value = { ...example, mysql: { ...example.mysql, password: '空格 # $ & \' " ` \\ 换行\n后缀' } };
  assert.deepEqual(validateServerConfig(JSON.parse(JSON.stringify(value))), value);
  for (const invalid of [null, [], {}, { ...example, mysql: [] }, { ...example, port: 0 }, { ...example, port: 65536 }, { ...example, port: '3001' }]) {
    assert.throws(() => validateServerConfig(invalid));
  }
  for (const invalid of [
    { port: 0 }, { port: '3306' }, { port: 65536 }, { port: 1.2 },
    { host: 'http://127.0.0.1' }, { host: '' }, { host: '127.0.0.1;exit' }, { host: '127.0.0.1:3306' },
    { database: '' }, { database: 'x`; DROP DATABASE x;' }, { database: 'a'.repeat(65) }, { database: 'mysql' }, { database: 'SYS' },
    { user: '' }, { user: 'root\nother' }, { password: null }, { password: 'x\0y' },
  ]) assert.throws(() => validateServerConfig({ ...example, mysql: { ...example.mysql, ...invalid } }));
  assert.equal(validateServerConfig({ ...example, mysql: { ...example.mysql, database: 'custom_database_2' } }).mysql.database, 'custom_database_2');
});

test('微信配置：留空为未启用，AppID 与 AppSecret 格式严格，错误信息不回显密钥', () => {
  const secret = 'a'.repeat(32);
  assert.equal(validateServerConfig({ ...example, wechat: { appId: '', appSecret: '' } }).wechat, null);
  assert.deepEqual(validateServerConfig({ ...example, wechat: { appId: ' wx0123456789abcdef ', appSecret: secret } }).wechat,
    { appId: 'wx0123456789abcdef', appSecret: secret, reminder: null });
  for (const wechat of [[], 'wx', { appId: 'wx0123456789abcdef' }, { appId: 'wx123', appSecret: secret }, { appId: 'wx0123456789abcdef', appSecret: 'z'.repeat(32) }]) {
    assert.throws(() => validateServerConfig({ ...example, wechat }), error => !error.message.includes('zzzz'));
  }
  const withReminder = reminder => validateServerConfig({ ...example, wechat: { appId: 'wx0123456789abcdef', appSecret: secret, reminder } }).wechat.reminder;
  assert.equal(withReminder({ templateId: '' }), null);
  assert.deepEqual(withReminder({ templateId: 'T'.repeat(43) }),
    { templateId: 'T'.repeat(43), state: 'formal', titleField: 'thing1', timeField: 'time2', noteField: null });
  assert.deepEqual(withReminder({ templateId: 'T'.repeat(43), titleField: 'thing3', timeField: 'date5', noteField: 'thing4', state: 'developer' }),
    { templateId: 'T'.repeat(43), state: 'developer', titleField: 'thing3', timeField: 'date5', noteField: 'thing4' });
  for (const reminder of [[], { templateId: 'bad id' }, { templateId: 'T'.repeat(43), titleField: 'thing' }, { templateId: 'T'.repeat(43), state: 'prod' }]) {
    assert.throws(() => withReminder(reminder));
  }
});

test('部署配置：JSON优先、缺失时读取env、损坏配置不得静默覆盖', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'shiguang-config-test-'));
  const root = pathToFileURL(`${temporary}${path.sep}`);
  try {
    assert.deepEqual(loadServerConfig(root, {}), example);
    await fs.writeFile(path.join(temporary, '.env'), "DB_HOST=localhost\nDB_PORT=3307\nDB_USER=app_user\nDB_DATABASE=test_app\nDB_PASSWORD='a # b'\nPORT=3100\n");
    assert.equal(loadServerConfig(root, {}).mysql.password, 'a # b');
    assert.equal(loadServerConfig(root, { DB_PORT: '3308' }).mysql.port, 3308);
    assert.equal(loadServerConfig(root, { WECHAT_APP_ID: 'wx0123456789abcdef', WECHAT_APP_SECRET: 'b'.repeat(32) }).wechat.appId, 'wx0123456789abcdef');
    await fs.writeFile(path.join(temporary, 'server-config.json'), '\uFEFF' + JSON.stringify(example));
    assert.deepEqual(loadServerConfig(root, { DB_USER: 'another', PORT: '8000' }), example);
    await fs.writeFile(path.join(temporary, 'server-config.json'), '{broken');
    assert.throws(() => loadServerConfig(root, {}), /JSON/);
    await fs.writeFile(path.join(temporary, 'server-config.json'), '{}');
    assert.throws(() => loadServerConfig(root, {}));
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
});

test('数据库初始化：连续执行保留已有用户数据和表结构', { timeout: 30000 }, async () => {
  const pool = await createDatabasePool();
  const email = `initialize-${randomUUID()}@shiguang.local`;
  try {
    await pool.execute('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))', ['初始化保留验收', email, 'x'.repeat(60)]);
    const [before] = await pool.execute('SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?', [email]);
    assert.equal(await initializeDatabase(), DATABASE_NAME);
    assert.equal(await initializeDatabase(), DATABASE_NAME);
    const [after] = await pool.execute('SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?', [email]);
    assert.deepEqual(after, before);
    const [tables] = await pool.query('SHOW TABLES');
    const names = tables.map(row => Object.values(row)[0]);
    for (const table of ['users', 'task_groups', 'tasks', 'sessions', 'wechat_identities', 'wechat_tickets']) assert.ok(names.includes(table));
  } finally {
    await pool.execute('DELETE FROM users WHERE email = ?', [email]);
    await pool.end();
  }
});
