import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

const env = process.env;
const host = env.MYSQL_HOST || env.MYSQLHOST || '127.0.0.1';
const sslFlag = (env.MYSQL_SSL ?? env.MYSQL_SSL_REQUIRED ?? '').trim().toLowerCase();
const sslEnabled = sslFlag ? ['1', 'true', 'yes', 'required', 'on'].includes(sslFlag) : /\.tidbcloud\.com$/i.test(host);
const caPath = env.MYSQL_SSL_CA_PATH?.trim();
const ssl = sslEnabled ? {
  minVersion: 'TLSv1.2' as const,
  rejectUnauthorized: env.MYSQL_SSL_REJECT_UNAUTHORIZED !== 'false',
  ...(caPath ? { ca: readFileSync(caPath, 'utf8') } : {}),
} : undefined;

export const pool = mysql.createPool({
  host,
  port: Number(env.MYSQL_PORT || env.MYSQLPORT || 3306),
  database: env.MYSQL_DATABASE || env.MYSQLDATABASE || 'worksphere',
  user: env.MYSQL_USER || env.MYSQLUSER || 'root',
  password: env.MYSQL_PASSWORD || env.MYSQLPASSWORD || '',
  ...(ssl ? { ssl } : {}),
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: 'Z',
  decimalNumbers: true,
  connectTimeout: 15000,
});
