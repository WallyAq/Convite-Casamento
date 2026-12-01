import { configuredDatabase } from './config.mjs';
import { transaction } from './db.mjs';
import { hashPassword } from './security.mjs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const username = (process.env.ADMIN_USERNAME || await rl.question('Usuário administrativo: ')).trim().toLowerCase();
rl.close();
let password = process.env.ADMIN_PASSWORD;
if (!password) {
  process.stdout.write('Senha (mínimo 12 caracteres, entrada oculta): ');
  const hidden = createInterface({ input: process.stdin, output: new Writable({ write(_chunk, _encoding, callback) { callback(); } }), terminal: true });
  password = await hidden.question('');
  hidden.close();
  process.stdout.write('\n');
}
delete process.env.ADMIN_PASSWORD;
if (!/^[a-z0-9._@-]{3,100}$/.test(username) || password.length < 12 || password.length > 200) {
  console.error('Use um usuário de 3 a 100 caracteres e senha de 12 a 200 caracteres.'); process.exit(1);
}
const db = await configuredDatabase();
try {
  const passwordHash = await hashPassword(password);
  await transaction(db, async tx => {
    await tx.prepare(`INSERT INTO admins(username,password_hash) VALUES(?,?)
      ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash`).run(username, passwordHash);
    await tx.prepare('DELETE FROM sessions WHERE admin_id=(SELECT id FROM admins WHERE username=?)').run(username);
  });
  console.log('Administrador salvo. Acesse /admin. Sessões anteriores foram encerradas.');
} finally { db.close(); }
