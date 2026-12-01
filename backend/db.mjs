import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { schema } from './schema.mjs';

export function openDatabase(filename) {
  if (filename !== ':memory:') mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    ${schema}

  `);
  return db;
}

export function transaction(db, fn) {
  if (db.remote) return db.withTransaction(fn);
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn(db);
    if (value && typeof value.then === 'function') return value.then(
      result => { db.exec('COMMIT'); return result; },
      error => { db.exec('ROLLBACK'); throw error; });
    db.exec('COMMIT'); return value;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

// A fila impede intercalar requisições locais enquanto uma transação está aberta.
const queues = new WeakMap();
export function databaseRequest(db, fn) {
  if (db.remote) return fn();
  const result = (queues.get(db) || Promise.resolve()).then(fn);
  queues.set(db, result.catch(() => {}));
  return result;
}

export const giftQuery = `SELECT g.*,
  CASE WHEN r.id IS NOT NULL THEN 'reserved' WHEN g.active=1 THEN 'available' ELSE 'unavailable' END AS status,
  r.guest_id, r.created_at AS reserved_at FROM gifts g LEFT JOIN reservations r ON r.gift_id=g.id`;

export async function guestDetails(db, id) {
  const guest = (await db.prepare(`SELECT g.id,g.name,g.max_companions,coalesce(r.status,'pending') AS status
    FROM guests g LEFT JOIN rsvps r ON r.guest_id=g.id WHERE g.id=?`).get(id));
  if (!guest) return null;
  guest.companions = (await db.prepare('SELECT name FROM companions WHERE guest_id=? ORDER BY id').all(id)).map(c => c.name);
  guest.gift = (await db.prepare(`${giftQuery} WHERE r.guest_id=?`).get(id)) || null;
  if (guest.gift) delete guest.gift.guest_id;
  return guest;
}
