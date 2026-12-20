import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { serverConfig } from './config.js';

export const DATABASE_NAME = serverConfig.mysql.database;
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  .split(';').map(statement => statement.trim()).filter(Boolean);

export async function createDatabasePool() {
  const options = {
    host: serverConfig.mysql.host,
    port: serverConfig.mysql.port,
    user: serverConfig.mysql.user,
    password: serverConfig.mysql.password,
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: ['DATE'],
    multipleStatements: false,
    connectTimeout: 10000,
  };
  const bootstrap = await mysql.createConnection(options);
  try {
    await bootstrap.query(
      'CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
      [DATABASE_NAME],
    );
  } finally {
    await bootstrap.end();
  }

  const pool = mysql.createPool({
    ...options,
    database: DATABASE_NAME,
    connectionLimit: 5,
    waitForConnections: true,
    queueLimit: 100,
  });

  try {
    for (const statement of schema) await pool.query(statement);
    await migrate(pool);
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}

// CREATE TABLE IF NOT EXISTS leaves older tables untouched, so columns added later are applied here.
async function migrate(pool) {
  const [columns] = await pool.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND COLUMN_NAME = 'remind_at'",
  );
  if (!columns.length) {
    await pool.query('ALTER TABLE tasks ADD COLUMN remind_at DATETIME(3) NULL AFTER due_date, ADD KEY tasks_remind (remind_at)');
  }
  const [repeatColumns] = await pool.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND COLUMN_NAME = 'repeat_rule'",
  );
  if (!repeatColumns.length) {
    try {
      await pool.query(`ALTER TABLE tasks ADD COLUMN repeat_rule JSON NULL,
        ADD COLUMN repeat_parent BIGINT UNSIGNED NULL UNIQUE, ADD COLUMN repeat_edited BOOLEAN NOT NULL DEFAULT FALSE`);
    } catch (error) {
      if (error.code !== 'ER_DUP_FIELDNAME') throw error;
    }
  }
  const [reminderColumns] = await pool.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'wechat_reminders' AND COLUMN_NAME = 'revision'",
  );
  if (!reminderColumns.length) {
    await pool.query('ALTER TABLE wechat_reminders ADD COLUMN revision BIGINT UNSIGNED NOT NULL DEFAULT 1');
  }
}

export async function transaction(pool, operation) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
