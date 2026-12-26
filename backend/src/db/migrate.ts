import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool } from './pool.js';

const migrationDirectory = path.resolve('migrations');
const connection = await pool.getConnection();
try {
  await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id VARCHAR(190) NOT NULL PRIMARY KEY,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const { readdir } = await import('node:fs/promises');
  const migrations = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
  for (const name of migrations) {
    const [existing] = await connection.execute<any[]>('SELECT id FROM schema_migrations WHERE id = ?', [name]);
    if (existing.length) continue;
    const sql = await readFile(path.join(migrationDirectory, name), 'utf8');
    for (const statement of sql.split(/;\s*(?:\r?\n|$)/).map((part) => part.trim()).filter(Boolean)) {
      await connection.query(statement);
    }
    await connection.execute('INSERT INTO schema_migrations (id) VALUES (?)', [name]);
    console.log(`Applied ${name}`);
  }
} finally {
  connection.release();
  await pool.end();
}
