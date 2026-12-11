import { readFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const opening = JSON.parse(readFileSync(new URL('./inventory.json', import.meta.url)));
const created = new Date().toISOString();
const products = [...opening.openingStock, ...opening.additionalProducts].map(({ product, category }) => ({ id: product.toLowerCase(), name: product, category }));
const initial = {
  products,
  batches: opening.openingStock.map(({ product, quantity }) => ({
    id: 'opening-' + product.toLowerCase(), product: product.toLowerCase(), quantity,
    received: quantity, held: 0, rejected: 0, cost: null, price: null, source: 'opening', supplier: '', unit: 'kg', created
  })),
  sales: [], claims: [], activity: [], inspections: [], suppliers: []
};

const databaseUrl = process.env.DATABASE_URL;
const databaseCa = process.env.DATABASE_TLS_CA;
const pool = databaseUrl ? new pg.Pool({
  connectionString: databaseUrl,
  ...(databaseCa && { ssl: { ca: databaseCa, rejectUnauthorized: true } }),
}) : null;
let local;
if (pool) {
  const { rowCount } = await pool.query('SELECT 1 FROM freshflow_shop WHERE id = 1');
  if (!rowCount) throw new Error('Apply the FreshFlow shop migrations before starting Express');
} else {
  mkdirSync('data', { recursive: true });
  local = new DatabaseSync(process.env.SQLITE_PATH || 'data/freshflow.sqlite');
  local.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS shop (id INTEGER PRIMARY KEY, document TEXT NOT NULL)');
  local.prepare('INSERT OR IGNORE INTO shop VALUES (1, ?)').run(JSON.stringify(initial));
}

export const storage = pool ? 'postgres' : 'sqlite';

export async function shop(change) {
  if (!pool) {
    if (change) local.exec('BEGIN IMMEDIATE');
    try {
      const state = JSON.parse(local.prepare('SELECT document FROM shop WHERE id = 1').get().document);
      if (!change) return state;
      const result = change(state);
      local.prepare('UPDATE shop SET document = ? WHERE id = 1').run(JSON.stringify(state));
      local.exec('COMMIT');
      return result;
    } catch (error) {
      if (change) local.exec('ROLLBACK');
      throw error;
    }
  }
  const client = await pool.connect();
  try {
    if (change) await client.query('BEGIN');
    const { rows } = await client.query('SELECT document FROM freshflow_shop WHERE id = 1' + (change ? ' FOR UPDATE' : ''));
    const state = rows[0].document;
    if (!change) return state;
    const result = change(state);
    await client.query('UPDATE freshflow_shop SET document = $1 WHERE id = 1', [state]);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (change) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
