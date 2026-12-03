import fs from 'node:fs';
import pg from 'pg';
import { env } from './env.js';

const { Pool, types } = pg;

types.setTypeParser(types.builtins.DATE, (value) => value);

function sslConfig() {
  if (!env.dbSsl) return false;
  if (env.dbSslCaPath) {
    return { ca: fs.readFileSync(env.dbSslCaPath, 'utf8'), rejectUnauthorized: true };
  }
  throw new Error('DB_SSL_CA_PATH is required when DB_SSL=true');
}

const _dbUrl = new URL(env.databaseUrl);
const pool = new Pool({
  host: _dbUrl.hostname,
  port: Number(_dbUrl.port) || 5432,
  database: _dbUrl.pathname.replace(/^\//, ''),
  user: decodeURIComponent(_dbUrl.username),
  password: decodeURIComponent(_dbUrl.password),
  ssl: sslConfig(),
  max: 10,
  min: 2, 
  idleTimeoutMillis: 120_000,
  connectionTimeoutMillis: 15_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

pool.on('connect', (client) => {
  client.on('error', (err) => console.error('PostgreSQL connection lost:', err.message));
});

const CONNECTION_ERROR_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', '57P01', '08000', '08001', '08003', '08006']);
const CONNECTION_ERROR_RE = /Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error/i;

function isConnectionError(err) {
  return CONNECTION_ERROR_CODES.has(err?.code) || CONNECTION_ERROR_RE.test(err?.message ?? '');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await pool.connect();
    } catch (err) {
      if (attempt >= attempts || !isConnectionError(err)) throw err;
      await sleep(250 * attempt);
    }
  }
}

export async function query(text, params = []) {
  const retryable = /^\s*select\b/i.test(text);
  for (let attempt = 1; ; attempt++) {
    const client = await connect();
    try {
      const result = await client.query(text, params);
      client.release();
      return result;
    } catch (err) {
      const broken = isConnectionError(err);
      client.release(broken ? err : undefined);
      if (broken && retryable && attempt < 2) continue;
      throw err;
    }
  }
}

export async function withTransaction(fn) {
  const client = await connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    broken = isConnectionError(err);
    if (!broken) await client.query('ROLLBACK').catch(() => { });
    throw err;
  } finally {
    client.release(broken || undefined);
  }
}

export async function testConnection() {
  const { rows } = await query('SELECT current_database() AS db');
  return rows[0].db;
}

setInterval(() => {
  query('SELECT 1').catch((err) => console.error('PostgreSQL heartbeat failed:', err.message));
}, 60_000).unref();

export default pool;
