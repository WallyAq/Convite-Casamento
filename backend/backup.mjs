import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, open, access, unlink } from 'node:fs/promises';
import path from 'node:path';
if (process.env.TURSO_DATABASE_URL) throw new Error('Este comando copia apenas o SQLite local. Para o banco de produção, use o backup/exportação do Turso.');
const source = path.resolve(process.env.DATABASE_PATH || './data/convite.sqlite');
const target = path.resolve(process.argv[2] || `./backups/convite-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
if (source === target) throw new Error('O destino deve ser diferente do banco principal.');
await access(source);
await mkdir(path.dirname(target), { recursive: true });
const file = await open(target, 'wx', 0o600); await file.close();
const db = new DatabaseSync(source, { readOnly: true });
try { await backup(db, target); console.log(`Backup criado: ${target}`); }
catch (error) { await unlink(target); throw error; }
finally { db.close(); }
