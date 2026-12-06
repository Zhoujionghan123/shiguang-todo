import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import dotenv from 'dotenv';

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1']);
const PROXY_NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);
const DEFAULT_NETWORK = Object.freeze({ host: '127.0.0.1', allowedHosts: [], trustProxy: false, tls: null });

function listValue(value) {
  return typeof value === 'string' ? value.split(',').map(item => item.trim()).filter(Boolean) : value;
}

function validHostname(value) {
  return isIP(value) !== 0 || (value.length <= 253
    && /^(?=.*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(value));
}

function validProxyEntry(value) {
  if (PROXY_NAMES.has(value) || isIP(value)) return true;
  const [address, bits, extra] = value.split('/');
  const family = isIP(address);
  return extra === undefined && family !== 0 && /^\d{1,3}$/.test(bits ?? '') && Number(bits) <= (family === 4 ? 32 : 128);
}

export function isLoopbackAddress(host) {
  return LOOPBACK_ADDRESSES.has(host);
}

export function validateNetworkConfig(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('network 必须是对象');
  const host = value.host ?? DEFAULT_NETWORK.host;
  if (typeof host !== 'string' || isIP(host) === 0) {
    throw new Error('network.host 必须是 IP 地址，例如 127.0.0.1、0.0.0.0 或本机局域网 IP');
  }
  const hosts = listValue(value.allowedHosts ?? []);
  if (!Array.isArray(hosts) || hosts.length > 32) throw new Error('network.allowedHosts 必须是不超过 32 项的列表');
  const allowedHosts = [...new Set(hosts.map(item => {
    const name = typeof item === 'string' ? item.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1') : '';
    if (!validHostname(name)) {
      throw new Error(`network.allowedHosts 含无效项：${String(item).slice(0, 80)}；只填域名或 IP，不要包含协议和端口`);
    }
    return name;
  }))];
  if (!isLoopbackAddress(host) && allowedHosts.length === 0) {
    throw new Error('监听 127.0.0.1 以外的地址时，必须在 network.allowedHosts（Docker 为 ALLOWED_HOSTS）中填写客户端访问用的域名或 IP');
  }
  let trustProxy = value.trustProxy ?? false;
  if (trustProxy !== false) {
    const entries = listValue(trustProxy);
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > 32
      || !entries.every(entry => typeof entry === 'string' && validProxyEntry(entry.trim().toLowerCase()))) {
      throw new Error('network.trustProxy 只能为 false，或由 loopback、uniquelocal、IP、CIDR 组成的列表');
    }
    trustProxy = entries.map(entry => entry.trim().toLowerCase()).join(',');
  }
  let tls = value.tls ?? null;
  if (tls !== null) {
    if (typeof tls !== 'object' || Array.isArray(tls)
      || ![tls.certFile, tls.keyFile].every(file => typeof file === 'string' && file.trim() && !file.includes('\0'))) {
      throw new Error('network.tls 必须同时包含 certFile 和 keyFile 文件路径');
    }
    tls = { certFile: tls.certFile.trim(), keyFile: tls.keyFile.trim() };
  }
  return { host, allowedHosts, trustProxy, tls };
}

export function validateWechatConfig(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('wechat 必须是对象或 null');
  const appId = typeof value.appId === 'string' ? value.appId.trim() : '';
  const appSecret = typeof value.appSecret === 'string' ? value.appSecret.trim() : '';
  if (!appId && !appSecret) return null;
  if (!/^wx[0-9a-f]{16}$/i.test(appId)) throw new Error('wechat.appId 应为 wx 开头的 18 位小程序 AppID');
  if (!/^[0-9a-f]{32}$/i.test(appSecret)) throw new Error('wechat.appSecret 应为 32 位小程序 AppSecret');
  return { appId, appSecret, reminder: validateReminderConfig(value.reminder) };
}

const FIELD_PATTERN = /^[a-z_]+\d+$/;

// Field keys come from the subscribe template chosen in the mini program console, such as thing1 and time2.
function validateReminderConfig(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('wechat.reminder 必须是对象或 null');
  const templateId = typeof value.templateId === 'string' ? value.templateId.trim() : '';
  if (!templateId) return null;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(templateId)) throw new Error('wechat.reminder.templateId 不是有效的订阅消息模板 ID');
  const field = (name, fallback) => {
    const key = value[name] === undefined || value[name] === '' ? fallback : value[name];
    if (key === null && name === 'noteField') return null;
    if (typeof key !== 'string' || !FIELD_PATTERN.test(key)) throw new Error(`wechat.reminder.${name} 应为模板字段名，例如 thing1、time2`);
    return key;
  };
  const state = value.state === undefined || value.state === '' ? 'formal' : value.state;
  if (!['formal', 'trial', 'developer'].includes(state)) throw new Error('wechat.reminder.state 只能为 formal、trial 或 developer');
  const titleField = field('titleField', 'thing1');
  const timeField = field('timeField', 'time2');
  const noteField = field('noteField', null);
  const fields = [titleField, timeField, noteField].filter(key => key !== null);
  if (new Set(fields).size !== fields.length) throw new Error('wechat.reminder 模板字段名不能重复');
  return { templateId, state, titleField, timeField, noteField };
}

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
  return {
    mysql: { host, port, database, user, password },
    port: value.port,
    network: validateNetworkConfig(value.network),
    wechat: validateWechatConfig(value.wechat),
  };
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
    network: {
      host: env.LISTEN_HOST || DEFAULT_NETWORK.host,
      allowedHosts: env.ALLOWED_HOSTS || [],
      trustProxy: env.TRUST_PROXY && env.TRUST_PROXY.toLowerCase() !== 'false' ? env.TRUST_PROXY : false,
      tls: env.TLS_CERT_FILE || env.TLS_KEY_FILE ? { certFile: env.TLS_CERT_FILE, keyFile: env.TLS_KEY_FILE } : null,
    },
    wechat: {
      appId: env.WECHAT_APP_ID, appSecret: env.WECHAT_APP_SECRET,
      reminder: {
        templateId: env.WECHAT_REMINDER_TEMPLATE_ID, state: env.WECHAT_REMINDER_STATE,
        titleField: env.WECHAT_REMINDER_TITLE_FIELD, timeField: env.WECHAT_REMINDER_TIME_FIELD, noteField: env.WECHAT_REMINDER_NOTE_FIELD,
      },
    },
  });
}

export const serverConfig = loadServerConfig();
