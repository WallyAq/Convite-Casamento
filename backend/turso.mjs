import { createClient } from '@libsql/client/web';
import { schemaStatements } from './schema.mjs';
import { HttpError } from './security.mjs';

// O mesmo contrato de consultas funciona no SQLite local e no cliente assíncrono.
export function tursoDatabase(client, root = client) {
  const execute = async (sql, args) => client.execute({ sql, args });
  return {
    remote: true,
    client,
    prepare(sql) {
      return {
        async get(...args) { const result = await execute(sql, args); return result.rows[0] ? { ...result.rows[0] } : undefined; },
        async all(...args) { const result = await execute(sql, args); return result.rows.map(row => ({ ...row })); },
        async run(...args) { const result = await execute(sql, args); return { changes: result.rowsAffected, lastInsertRowid: result.lastInsertRowid }; },
      };
    },
    async batch(statements) { return client.batch(statements, 'write'); },
    async withTransaction(fn) {
      const tx = await root.transaction('write');
      try { const result = await fn(tursoDatabase(tx, root)); await tx.commit(); return result; }
      catch (error) { if (!tx.closed) await tx.rollback().catch(() => {}); throw error; }
      finally { tx.close(); }
    },
    close() { root.close(); },
  };
}

export async function initializeTurso(client) {
  // DDL idempotente; não redefine contas, respostas nem reservas existentes.
  // O serviço remoto não permite PRAGMA user_version, usado somente no arquivo local.
  await client.batch(schemaStatements.filter(sql => !/^PRAGMA\b/i.test(sql)), 'write');
  return tursoDatabase(client);
}

let databasePromise;
export function getTursoDatabase(env = process.env) {
  if (!env.TURSO_DATABASE_URL || !env.TURSO_AUTH_TOKEN) throw new HttpError(503, 'Configure TURSO_DATABASE_URL e TURSO_AUTH_TOKEN no servidor.');
  databasePromise ||= (async () => {
    const redact = message => String(message).split(env.TURSO_AUTH_TOKEN.trim()).join('[token]')
      .split(env.TURSO_DATABASE_URL.trim()).join('[database]')
      .replace(/(?:https?|libsql|wss?):\/\/[^\s"']+/g, '[url]');
    const client = createClient({ url: env.TURSO_DATABASE_URL.trim(), authToken: env.TURSO_AUTH_TOKEN.trim(), intMode: 'number' });
    try { return await initializeTurso(client); }
    catch (error) {
      console.error('Inicialização do Turso:', error.code || error.name, redact(error.message).slice(0, 500));
      client.close(); databasePromise = undefined; throw error;
    }
  })();
  return databasePromise;
}
