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
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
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
