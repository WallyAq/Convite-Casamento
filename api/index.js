import { getTursoDatabase } from '../backend/turso.mjs';
import { createApi } from '../backend/api.mjs';
import { securityHeaders, sendError } from '../backend/http.mjs';

let apiPromise;
export default async function handler(req, res) {
  securityHeaders(res, true);
  try {
    apiPromise ||= getTursoDatabase().then(db => createApi(db, {
      production: true,
      // Host é roteado/validado pela Vercel. A comparação continua exigindo
      // Origin idêntica à origem do projeto, inclusive em domínios de preview.
      origin: request => process.env.APP_ORIGIN || `https://${request.headers.host}`,
      trustProxy: true,
      setupHash: process.env.ADMIN_SETUP_HASH,
      setupExpires: process.env.ADMIN_SETUP_EXPIRES,
    })).catch(error => { apiPromise = undefined; throw error; });
    const api = await apiPromise;
    const url = new URL(req.url, 'https://localhost');
    // O rewrite encaminha path como query sem expor detalhes ao frontend.
    if (url.pathname === '/api/index' && url.searchParams.has('route')) url.pathname = `/api/${url.searchParams.get('route')}`;
    await api(req, res, url);
  } catch (error) { sendError(res, error); }
}
