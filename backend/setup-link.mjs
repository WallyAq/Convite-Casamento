import { configuredDatabase } from './config.mjs';
import { transaction } from './db.mjs';
import { randomToken, hashToken } from './security.mjs';
const origin = process.argv[2] || process.env.APP_ORIGIN;
if (!origin || !/^https?:\/\/[^/]+$/.test(origin)) throw new Error('Informe a origem do convite: npm run admin:setup-link -- https://seu-convite.vercel.app');
const db = await configuredDatabase();
try {
  const token = randomToken();
  await transaction(db, async tx => {
    if ((await tx.prepare('SELECT count(*) AS n FROM admins').get()).n) throw new Error('Já existe um administrador. Use admin:create para redefinir a senha.');
    await tx.prepare('DELETE FROM admin_setup').run();
    await tx.prepare('INSERT INTO admin_setup(token_hash,expires_at) VALUES(?,?)').run(hashToken(token), Date.now() + 24 * 3600000);
  });
  // Apenas o hash é persistido. O fragmento não é enviado em logs/Referer.
  console.log(`Abra em até 24 horas para escolher usuário e senha:\n${origin}/admin#configurar=${token}`);
} finally { db.close(); }
