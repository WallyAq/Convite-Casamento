export async function configuredDatabase(env = process.env) {
  if (env.TURSO_DATABASE_URL || env.TURSO_AUTH_TOKEN) {
    const { getTursoDatabase } = await import('./turso.mjs');
    return getTursoDatabase(env);
  }
  if (env.VERCEL) throw new Error('Configure a conexão com o Turso antes de publicar.');
  const { openDatabase } = await import('./db.mjs');
  return openDatabase(env.DATABASE_PATH || './data/convite.sqlite');
}
