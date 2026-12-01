import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import dotenv from 'dotenv';

export function validateServerConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !value.mysql || typeof value.mysql !== 'object' || Array.isArray(value.mysql)) {
    throw new Error('服务器配置必须包含 mysql 对象和 port 端口');
  }
  const { host, port, database, user, password } = value.mysql;
  if (typeof host !== 'string' || host.length > 253 || !(isIP(host) || /^[A-Za-z0-9_.\-]+$/.test(host))) {
    throw new Error('MySQL 主机地址无效，请填写主机名或 IP，不要包含协议和端口');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MySQL 端口必须为 1 至 65535 的整数');
  if (typeof database !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(database)) {
    throw new Error('数据库名称仅允许 1 至 64 位字母、数字和下划线');
  }
  if (['mysql', 'information_schema', 'performance_schema', 'sys'].includes(database.toLowerCase())) {
    throw new Error('不能使用 MySQL 系统数据库，请填写拾光待办的业务库名');
  }
  if (typeof user !== 'string' || !user.trim() || user.length > 128 || /[\x00-\x1f\x7f]/.test(user)) {
    throw new Error('MySQL 用户名无效');
  }
  if (typeof password !== 'string' || password.includes('\0')) throw new Error('MySQL 密码必须是字符串且不能含空字符');
  if (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535) {
    throw new Error('服务端口必须为 1 至 65535 的整数');
  }
  return { mysql: { host, port, database, user, password }, port: value.port };
}

export function loadServerConfig(root = new URL('../', import.meta.url), environment = process.env) {
  let configuration;
  try {
    configuration = JSON.parse(readFileSync(new URL('server-config.json', root), 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('无法读取 server-config.json，请检查 JSON 格式与文件权限');
  }
  if (configuration !== undefined) return validateServerConfig(configuration);
  let values = {};
  try { values = dotenv.parse(readFileSync(new URL('.env', root))); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('无法读取 .env 数据库配置'); }
  const env = { ...values, ...environment };
  return validateServerConfig({
    mysql: {
      host: env.DB_HOST || '127.0.0.1',
      port: Number(env.DB_PORT || 3306),
      database: env.DB_DATABASE || 'shiguang_todo',
      user: env.DB_USER || 'root',
      password: env.DB_PASSWORD || '',
    },
    port: Number(env.PORT || 3001),
  });
}

export const serverConfig = loadServerConfig();
