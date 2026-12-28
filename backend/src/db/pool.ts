import mysql from 'mysql2/promise';

const env = process.env;

export const pool = mysql.createPool({
  host: env.MYSQL_HOST || env.MYSQLHOST || '127.0.0.1',
  port: Number(env.MYSQL_PORT || env.MYSQLPORT || 3306),
  database: env.MYSQL_DATABASE || env.MYSQLDATABASE || 'worksphere',
  user: env.MYSQL_USER || env.MYSQLUSER || 'root',
  password: env.MYSQL_PASSWORD || env.MYSQLPASSWORD || '',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: 'Z',
  decimalNumbers: true,
  connectTimeout: 15000,
});
