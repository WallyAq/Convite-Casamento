import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { configuredDatabase } from './backend/config.mjs';
import { createApi } from './backend/api.mjs';
import { HttpError } from './backend/security.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

const publicFiles = new Set(['index.html','script.js','style.css','guest.js','admin.html','admin.js']);

export function createApp({ db, production = false, origin = '', trustProxy = false, setupHash = '', setupExpires = 0 } = {}) {
  const api = createApi(db, { production, origin, trustProxy, setupHash, setupExpires });
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http:; font-src 'self'; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) { await api(req, res, url); return; }
      if (!['GET','HEAD'].includes(req.method)) throw new HttpError(405, 'Método não permitido.');
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'Endereço inválido.'); }
      const relative = pathname === '/' ? 'index.html' : pathname === '/admin' || pathname === '/admin/' ? 'admin.html' : pathname.slice(1);
      const asset = /^assets\/[a-zA-Z0-9_. %~\-]+$/.test(relative) && Boolean(mime[path.extname(relative)]);
      if (!publicFiles.has(relative) && !asset) throw new HttpError(404, 'Página não encontrada.');
      const content = await readFile(path.join(root, relative)).catch(() => { throw new HttpError(404, 'Arquivo não encontrado.'); });
      res.writeHead(200, { 'Content-Type': mime[path.extname(relative)], 'Content-Length': content.length, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error('Falha na requisição:', error.code || error.name);
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: status === 500 ? 'Não foi possível concluir. Tente novamente.' : error.message }));
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida.');
  const production = process.env.NODE_ENV === 'production';
  const origin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`;
  if (production && !/^https:\/\/[^/]+$/.test(origin)) throw new Error('Em produção, configure APP_ORIGIN com https://dominio (sem barra final).');
  const db = await configuredDatabase();
  const server = createApp({ db, production, origin, trustProxy: process.env.TRUST_PROXY === 'true' });
  server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Convite: ${origin} | Painel: ${origin}/admin`));
  const shutdown = () => server.close(() => { db.close(); process.exit(0); });
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
