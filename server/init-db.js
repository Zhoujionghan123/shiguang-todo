import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export async function initializeDatabase() {
  const { createDatabasePool, DATABASE_NAME } = await import('./db.js');
  const pool = await createDatabasePool();
  try {
    const [tables] = await pool.query('SHOW TABLES');
    const names = tables.map(table => Object.values(table)[0]);
    if (!['users', 'task_groups', 'tasks', 'sessions'].every(name => names.includes(name))) {
      throw new Error('数据库表初始化不完整');
    }
    return DATABASE_NAME;
  } finally { await pool.end(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.includes('--show-config')) {
      const { serverConfig } = await import('./config.js');
      process.stdout.write(JSON.stringify(serverConfig));
    } else if (process.argv.includes('--check-config')) {
      await import('./config.js');
      console.log('服务器配置校验通过。');
    } else {
      const name = await initializeDatabase();
      console.log(`数据库 ${name} 初始化完成：用户、分组、待办和会话表已就绪，已有数据保留。`);
    }
  } catch (error) {
    const messages = {
      ER_ACCESS_DENIED_ERROR: 'MySQL 用户名或密码不正确，请运行配置MySQL.cmd 修改配置。',
      ER_DBACCESS_DENIED_ERROR: 'MySQL 用户无目标数据库权限，请为该用户授予目标库的建库、建表及读写权限。',
      ER_TABLEACCESS_DENIED_ERROR: 'MySQL 用户缺少建表或读写权限，请检查目标数据库授权。',
      ECONNREFUSED: '无法连接 MySQL，请确认 MySQL 已安装并启动，主机和端口正确。',
      ENOTFOUND: 'MySQL 主机名无法解析，请检查主机地址。',
      ETIMEDOUT: '连接 MySQL 超时，请检查数据库地址和运行状态。',
      MODULE_NOT_FOUND: '缺少服务运行依赖，请使用完整的服务端部署包。',
      ERR_MODULE_NOT_FOUND: '缺少服务运行依赖，请使用完整的服务端部署包。',
    };
    const message = messages[error.code] || (error.code
      ? '数据库初始化失败，请检查 MySQL 配置、权限和版本。'
      : error.message);
    console.error(message);
    process.exitCode = 1;
  }
}
