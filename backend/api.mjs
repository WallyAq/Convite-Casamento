import { giftQuery, guestDetails, transaction, databaseRequest } from './db.mjs';
import { randomToken, hashToken, verifyPassword, hashPassword, cookieValue, setCookie, HttpError, demand } from './security.mjs';
import { text, guestInput, giftInput } from './validation.mjs';
import { parseImport } from './imports.mjs';

async function readBody(req, limit = 64 * 1024) {
  demand(!req.headers['content-length'] || Number(req.headers['content-length']) <= limit, 'Arquivo ou requisição muito grande.', 413);
  // A Vercel pode entregar o corpo já interpretado em vez do stream original.
  if (req.body !== undefined) {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    demand(buffer.length <= limit, 'Arquivo ou requisição muito grande.', 413);
    return buffer;
  }
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; demand(size <= limit, 'Arquivo ou requisição muito grande.', 413); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
async function jsonBody(req) {
  demand(req.headers['content-type']?.split(';')[0] === 'application/json', 'Use JSON.', 415);
  let body;
  try { body = JSON.parse((await readBody(req)).toString('utf8')); } catch (error) {
    if (error instanceof HttpError) throw error; throw new HttpError(400, 'JSON inválido.');
  }
  demand(body && typeof body === 'object' && !Array.isArray(body), 'Dados inválidos.');
  return body;
}
function sqlConflict(error, message = 'Já existe um convidado com esse nome ou telefone.') {
  if (error instanceof HttpError) throw error;
  if ((error.code?.startsWith('ERR_SQLITE') || error.code?.startsWith('SQLITE_CONSTRAINT')) && /UNIQUE|constraint|Limite|indisponível/i.test(error.message)) throw new HttpError(409, message);
  throw error;
}
export function guestStatement(data) {
  return { sql: 'INSERT INTO guests(name,phone,identity_key,max_companions,access_token) VALUES(?,?,?,?,?)',
    args: [data.name, data.phone, data.identity_key, data.max_companions, randomToken()] };
}
export function giftStatement(data) {
  return { sql: 'INSERT INTO gifts(name,description,image_url,price_cents,external_url,active) VALUES(?,?,?,?,?,?)',
    args: [data.name, data.description, data.image_url, data.price_cents, data.external_url, data.active] };
}
export async function insertGuest(db, data) {
  const { sql, args } = guestStatement(data);
  return Number((await db.prepare(sql).run(...args)).lastInsertRowid);
}
export async function insertGift(db, data) {
  const { sql, args } = giftStatement(data);
  return Number((await db.prepare(sql).run(...args)).lastInsertRowid);
}
async function reserveGift(db, guestId, giftId) {
  const current = await db.prepare('SELECT gift_id FROM reservations WHERE guest_id=?').get(guestId);
  if (current?.gift_id === giftId) return;
  demand(!current, 'Você já escolheu um presente. Fale com o casal para trocar.', 409);
  const available = await db.prepare(`${giftQuery} WHERE g.id=?`).get(giftId);
  demand(available && available.status === 'available', 'Este presente não está mais disponível. Escolha outro.', 409);
  await db.prepare('INSERT INTO reservations(guest_id,gift_id) VALUES(?,?)').run(guestId, giftId);
}
export function createApi(db, { production, origin, trustProxy, setupHash = '', setupExpires = 0 }) {
  let dummyHash;
  let activeLogins = 0;
  const handle = async function api(req, res, url) {
    const route = url.pathname, method = req.method;
    const send = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    if (!['GET','POST','PUT','DELETE'].includes(method)) throw new HttpError(405, 'Método não permitido.');
    if (method !== 'GET') {
      demand(req.headers['x-requested-with'] === 'Convite', 'Requisição não autorizada.', 403);
      const allowedOrigin = typeof origin === 'function' ? origin(req) : origin;
      demand(!req.headers.origin || req.headers.origin === allowedOrigin, 'Origem não autorizada.', 403);
      demand(!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] !== 'cross-site', 'Origem não autorizada.', 403);
    }
    if (route === '/api/settings' && method === 'GET') return send((await db.prepare('SELECT couple_name,whatsapp FROM settings WHERE id=1').get()));
    if (route === '/api/gifts' && method === 'GET') {
      // Catálogo público: nenhuma identificação do convidado ou da reserva.
      return send(await db.prepare(`SELECT id,name,description,image_url,price_cents,external_url,status
        FROM (${giftQuery}) ORDER BY id DESC`).all());
    }
    if (route === '/api/confirmation' && method === 'POST') {
      const body = await jsonBody(req);
      demand(body.confirmed === true, 'Confirme sua presença para continuar.');
      const giftId = body.gift_id;
      demand(giftId === undefined || (Number.isSafeInteger(giftId) && giftId > 0), 'Presente inválido.');
      const token = cookieValue(req, 'guest_access');
      const session = token && await db.prepare('SELECT id,access_token FROM guests WHERE access_token=?').get(token);
      demand(body.expected_guest_id === undefined || body.expected_guest_id === session?.id,
        'Sua sessão mudou. Reabra a confirmação e tente novamente.', 409);
      const input = session ? null : guestInput({ name: body.name, phone: body.phone });
      if (input) {
        demand(input.phone, 'Informe seu telefone com DDD.');
        const ip = trustProxy ? (req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').at(-1).trim() : req.socket.remoteAddress;
        const now = Date.now();
        await db.prepare('DELETE FROM login_attempts WHERE expires_at < ?').run(now);
        const attempt = await db.prepare(`INSERT INTO login_attempts(key,attempts,expires_at) VALUES(?,1,?)
          ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 RETURNING attempts`).get(hashToken(`confirmation:${ip}`), now + 15 * 60000);
        demand(attempt.attempts <= 30, 'Muitas tentativas. Aguarde 15 minutos.', 429);
      }
      let identity;
      try {
        identity = await transaction(db, async tx => {
          let current = session;
          if (input) {
            const matches = await tx.prepare('SELECT id,identity_key,phone,access_token FROM guests WHERE identity_key=? OR phone=?').all(input.identity_key, input.phone);
            if (matches.length) {
              current = matches[0];
              demand(matches.length === 1 && current.identity_key === input.identity_key && (!current.phone || current.phone === input.phone),
                'Nome ou telefone já cadastrado. Confira os dados ou fale com o casal.', 409);
              // Uma confirmação existente só pode ser alterada pela sessão que a criou.
              demand(!(await tx.prepare('SELECT guest_id FROM rsvps WHERE guest_id=?').get(current.id)) &&
                !(await tx.prepare('SELECT guest_id FROM reservations WHERE guest_id=?').get(current.id)),
                'Essa confirmação já foi registrada. Para alterar, use o mesmo navegador ou fale com o casal.', 409);
              await tx.prepare('UPDATE guests SET phone=? WHERE id=?').run(input.phone, current.id);
            } else {
              const id = await insertGuest(tx, input);
              current = await tx.prepare('SELECT id,access_token FROM guests WHERE id=?').get(id);
            }
          }
          await tx.prepare(`INSERT INTO rsvps(guest_id,status) VALUES(?,'confirmed') ON CONFLICT(guest_id)
            DO UPDATE SET status='confirmed',updated_at=CURRENT_TIMESTAMP`).run(current.id);
          if (giftId !== undefined) await reserveGift(tx, current.id, giftId);
          return current;
        });
      } catch (error) { sqlConflict(error, 'Este presente ou estes dados já foram confirmados. Atualize a lista e tente novamente.'); }
      setCookie(res, 'guest_access', identity.access_token, 30 * 86400, production);
      return send(await guestDetails(db, identity.id));
    }
    if (route === '/api/admin/setup' && method === 'POST') {
      const body = await jsonBody(req);
      demand(typeof body.token === 'string' && /^[\w-]{43}$/.test(body.token), 'Link de configuração inválido ou expirado.', 403);
      const tokenHash = hashToken(body.token);
      const valid = await db.prepare('SELECT token_hash FROM admin_setup WHERE token_hash=? AND expires_at>?').get(tokenHash, Date.now());
      demand(valid || (tokenHash === String(setupHash).trim() && Number(setupExpires) > Date.now()), 'Link de configuração inválido ou expirado.', 403);
      demand(!(await db.prepare('SELECT id FROM admins LIMIT 1').get()), 'A conta do casal já foi configurada. Entre com seu usuário e senha.', 409);
      const username = text(body.username, 'Usuário', 100).toLowerCase();
      demand(/^[a-z0-9._@-]{3,100}$/.test(username), 'Usuário: use de 3 a 100 letras, números, ponto, hífen ou @.');
      demand(typeof body.password === 'string' && body.password.length >= 12 && body.password.length <= 200, 'Escolha uma senha de 12 a 200 caracteres.');
      demand(activeLogins < 4, 'Aguarde um instante e tente novamente.', 429);
      activeLogins++;
      let passwordHash;
      try { passwordHash = await hashPassword(body.password); } finally { activeLogins--; }
      await transaction(db, async tx => {
        demand(!(await tx.prepare('SELECT id FROM admins LIMIT 1').get()), 'A conta do casal já foi configurada. Entre com seu usuário e senha.', 409);
        await tx.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)').run(username, passwordHash);
        await tx.prepare('DELETE FROM admin_setup').run();
      });
      return send({ ok: true }, 201);
    }
    if (route === '/api/admin/login' && method === 'POST') {
      const body = await jsonBody(req);
      const username = text(body.username, 'Usuário', 100).toLowerCase();
      demand(typeof body.password === 'string' && body.password.length <= 200, 'Credenciais inválidas.', 401);
      const ip = trustProxy ? (req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').at(-1).trim() : req.socket.remoteAddress;
      const key = hashToken(ip || 'unknown'), now = Date.now();
      (await db.prepare('DELETE FROM login_attempts WHERE expires_at < ?').run(now));
      demand(activeLogins < 4, 'Aguarde um instante e tente novamente.', 429);
      const attempt = await db.prepare(`INSERT INTO login_attempts(key,attempts,expires_at) VALUES(?,1,?)
        ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 RETURNING attempts`).get(key, now + 15 * 60 * 1000);
      demand(attempt.attempts <= 10, 'Muitas tentativas. Aguarde 15 minutos.', 429);
      const admin = (await db.prepare('SELECT * FROM admins WHERE username=?').get(username));
      activeLogins++;
      let valid;
      try {
        dummyHash ||= hashPassword(randomToken());
        valid = await verifyPassword(body.password, admin?.password_hash || await dummyHash);
      } finally { activeLogins--; }
      demand(valid && admin, 'Usuário ou senha incorretos.', 401);
      (await db.prepare('DELETE FROM login_attempts WHERE key=?').run(key));
      (await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now));
      const token = randomToken();
      (await db.prepare('INSERT INTO sessions(token_hash,admin_id,expires_at) VALUES(?,?,?)').run(hashToken(token), admin.id, now + 12 * 3600000));
      setCookie(res, 'admin_session', token, 12 * 3600, production);
      return send({ username: admin.username });
    }
    if (route.startsWith('/api/admin/')) {
      const token = cookieValue(req, 'admin_session');
      const session = token && (await db.prepare(`SELECT a.username FROM sessions s JOIN admins a ON a.id=s.admin_id
        WHERE s.token_hash=? AND s.expires_at>?`).get(hashToken(token), Date.now()));
      demand(session, 'Entre no painel para continuar.', 401);
      if (route === '/api/admin/session' && method === 'GET') return send(session);
      if (route === '/api/admin/logout' && method === 'POST') {
        (await db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token)));
        setCookie(res, 'admin_session', '', 0, production); return send({ ok: true });
      }
      if (route === '/api/admin/overview' && method === 'GET') {
        const guests = (await db.prepare(`SELECT g.*,coalesce(r.status,'pending') AS status,r.updated_at,
          (SELECT count(*) FROM companions c WHERE c.guest_id=g.id) AS companion_count,
          gift.name AS gift_name,gift.id AS gift_id FROM guests g LEFT JOIN rsvps r ON r.guest_id=g.id
          LEFT JOIN reservations res ON res.guest_id=g.id LEFT JOIN gifts gift ON gift.id=res.gift_id ORDER BY g.name`).all());
        const companions = (await db.prepare('SELECT guest_id,name FROM companions ORDER BY id').all());
        for (const guest of guests) guest.companions = companions.filter(c => c.guest_id === guest.id).map(c => c.name);
        const gifts = (await db.prepare(`${giftQuery} ORDER BY g.id DESC`).all());
        return send({ guests, gifts, settings: (await db.prepare('SELECT couple_name,whatsapp FROM settings WHERE id=1').get()),
          summary: { total: guests.length, confirmed: guests.filter(g => g.status === 'confirmed').length,
            declined: guests.filter(g => g.status === 'declined').length, pending: guests.filter(g => g.status === 'pending').length,
            attendees: guests.reduce((n, g) => n + (g.status === 'confirmed' ? 1 + g.companion_count : 0), 0),
            available_gifts: gifts.filter(g => g.status === 'available').length, reserved_gifts: gifts.filter(g => g.status === 'reserved').length } });
      }
      if (route === '/api/admin/settings' && method === 'PUT') {
        const body = await jsonBody(req), couple = text(body.couple_name, 'Nome do casal');
        const phone = text(body.whatsapp, 'WhatsApp', 20, false).replace(/[+\s()-]/g, '');
        demand(!phone || /^\d{10,15}$/.test(phone), 'WhatsApp: inclua país e DDD, apenas dígitos.');
        (await db.prepare('UPDATE settings SET couple_name=?,whatsapp=? WHERE id=1').run(couple, phone)); return send({ ok: true });
      }
      const importer = route.match(/^\/api\/admin\/(guests|gifts)\/import$/);
      if (importer && method === 'POST') {
        const kind = importer[1], format = url.searchParams.get('format');
        demand(['csv','xlsx'].includes(format), 'Envie CSV ou Excel .xlsx.');
        const rows = await parseImport(await readBody(req, 2 * 1024 * 1024), format, kind);
        demand(rows.length > 0, 'Arquivo sem dados.');
        if (db.remote) {
          if (kind === 'guests') {
            const existing = await db.prepare('SELECT identity_key,phone FROM guests').all();
            const names = new Set(existing.map(g => g.identity_key)), phones = new Set(existing.map(g => g.phone).filter(Boolean));
            for (const row of rows) {
              demand(!names.has(row.data.identity_key) && (!row.data.phone || !phones.has(row.data.phone)), `Linha ${row.line}: já existe um convidado com esse nome ou telefone.`, 409);
              names.add(row.data.identity_key); if (row.data.phone) phones.add(row.data.phone);
            }
          }
          // Uma única chamada de rede: não estoura o timeout de uma transação
          // interativa ao importar centenas de linhas. Batch é atômico no Turso.
          try { await db.batch(rows.map(row => (kind === 'guests' ? guestStatement : giftStatement)(row.data))); }
          catch (error) {
            const row = rows[error.statementIndex];
            try { sqlConflict(error); }
            catch (detail) {
              if (!(detail instanceof HttpError)) throw detail;
              throw new HttpError(detail.status, `${row ? `Linha ${row.line}: ` : ''}${detail.message}`);
            }
          }
        } else await transaction(db, async tx => {
          for (const row of rows) {
            try { await (kind === 'guests' ? insertGuest : insertGift)(tx, row.data); }
            catch (error) { try { sqlConflict(error); } catch (detail) { throw new HttpError(detail.status || 400, `Linha ${row.line}: ${detail.message}`); } }
          }
        });
        return send({ imported: rows.length }, 201);
      }
      const entity = route.match(/^\/api\/admin\/(guests|gifts)(?:\/(\d+))?$/);
      if (entity) {
        const kind = entity[1], id = entity[2] ? Number(entity[2]) : null;
        if (id) demand((await db.prepare(`SELECT id FROM ${kind} WHERE id=?`).get(id)), 'Registro não encontrado.', 404);
        if (method === 'DELETE' && id) { (await db.prepare(`DELETE FROM ${kind} WHERE id=?`).run(id)); return send({ ok: true }); }
        if ((method === 'POST' && !id) || (method === 'PUT' && id)) {
          const data = kind === 'guests' ? guestInput(await jsonBody(req)) : giftInput(await jsonBody(req));
          try {
            if (!id) return send({ id: await (kind === 'guests' ? insertGuest : insertGift)(db, data) }, 201);
            if (kind === 'guests') {
              const count = (await db.prepare('SELECT count(*) AS n FROM companions WHERE guest_id=?').get(id)).n;
              demand(data.max_companions >= count, `Já há ${count} acompanhante(s) confirmado(s). O limite não pode ser menor.`, 409);
              (await db.prepare('UPDATE guests SET name=?,phone=?,identity_key=?,max_companions=? WHERE id=?').run(data.name, data.phone, data.identity_key, data.max_companions, id));
            } else (await db.prepare('UPDATE gifts SET name=?,description=?,image_url=?,price_cents=?,external_url=?,active=? WHERE id=?')
              .run(data.name, data.description, data.image_url, data.price_cents, data.external_url, data.active, id));
          } catch (error) { sqlConflict(error); }
          return send({ ok: true });
        }
      }
      const rotate = route.match(/^\/api\/admin\/guests\/(\d+)\/rotate-link$/);
      if (rotate && method === 'POST') {
        demand((await db.prepare('UPDATE guests SET access_token=? WHERE id=?').run(randomToken(), Number(rotate[1]))).changes, 'Convidado não encontrado.', 404);
        return send({ ok: true });
      }
      const release = route.match(/^\/api\/admin\/gifts\/(\d+)\/reservation$/);
      if (release && method === 'DELETE') { (await db.prepare('DELETE FROM reservations WHERE gift_id=?').run(Number(release[1]))); return send({ ok: true }); }
    }
    if (route === '/api/guest/session' && method === 'POST') {
      const body = await jsonBody(req);
      demand(typeof body.token === 'string' && /^[\w-]{43}$/.test(body.token), 'Link individual inválido.', 401);
      const guest = (await db.prepare('SELECT id FROM guests WHERE access_token=?').get(body.token));
      demand(guest, 'Link inválido ou revogado. Solicite seu convite ao casal.', 401);
      setCookie(res, 'guest_access', body.token, 30 * 86400, production); return send(await guestDetails(db, guest.id));
    }
    if (route.startsWith('/api/guest/')) {
      const token = cookieValue(req, 'guest_access');
      const guest = token && (await db.prepare('SELECT id,max_companions FROM guests WHERE access_token=?').get(token));
      demand(guest, 'Informe seu nome e telefone para confirmar sua presença.', 401);
      if (route === '/api/guest/me' && method === 'GET') return send(await guestDetails(db, guest.id));
      if (route === '/api/guest/logout' && method === 'POST') { setCookie(res, 'guest_access', '', 0, production); return send({ ok: true }); }
      if (route === '/api/guest/gifts' && method === 'GET') {
        return send((await db.prepare(`${giftQuery} ORDER BY g.id DESC`).all()).map(({guest_id, ...gift}) => ({ ...gift, mine: guest_id === guest.id })));
      }
      if (route === '/api/guest/rsvp' && method === 'PUT') {
        const body = await jsonBody(req);
        demand(body.expected_guest_id === undefined || body.expected_guest_id === guest.id, 'Sua sessão mudou em outra aba. Reabra a confirmação antes de responder.', 409);
        demand(['confirmed','declined'].includes(body.status), 'Selecione confirmar ou recusar.');
        demand(Array.isArray(body.companions), 'Informe os acompanhantes.');
        demand(body.companions.length <= guest.max_companions, 'Quantidade de acompanhantes acima do limite.');
        demand(body.status === 'confirmed' || body.companions.length === 0, 'Uma recusa não pode incluir acompanhantes.');
        const names = body.companions.map(name => text(name, 'Nome do acompanhante'));
        demand(new Set(names.map(n => n.toLocaleLowerCase('pt-BR'))).size === names.length, 'Não repita nomes de acompanhantes.');
        if (db.remote) {
          await db.batch([
            { sql: 'DELETE FROM companions WHERE guest_id=?', args: [guest.id] },
            { sql: `INSERT INTO rsvps(guest_id,status) VALUES(?,?) ON CONFLICT(guest_id)
              DO UPDATE SET status=excluded.status,updated_at=CURRENT_TIMESTAMP`, args: [guest.id, body.status] },
            ...names.map(name => ({ sql: 'INSERT INTO companions(guest_id,name) VALUES(?,?)', args: [guest.id, name] })),
          ]);
        } else await transaction(db, async tx => {
          (await tx.prepare('DELETE FROM companions WHERE guest_id=?').run(guest.id));
          (await tx.prepare(`INSERT INTO rsvps(guest_id,status) VALUES(?,?) ON CONFLICT(guest_id)
            DO UPDATE SET status=excluded.status,updated_at=CURRENT_TIMESTAMP`).run(guest.id, body.status));
          for (const name of names) (await tx.prepare('INSERT INTO companions(guest_id,name) VALUES(?,?)').run(guest.id, name));
        });
        return send(await guestDetails(db, guest.id));
      }
      if (route === '/api/guest/reservation' && method === 'POST') {
        const body = await jsonBody(req);
        demand(body.expected_guest_id === undefined || body.expected_guest_id === guest.id, 'Sua sessão mudou em outra aba. Reabra a confirmação antes de escolher.', 409);
        demand(Number.isSafeInteger(body.gift_id) && body.gift_id > 0, 'Presente inválido.');
        try {
          await transaction(db, async tx => {
            demand((await tx.prepare('SELECT status FROM rsvps WHERE guest_id=?').get(guest.id))?.status === 'confirmed',
              'Confirme sua presença antes de escolher um presente.', 409);
            await reserveGift(tx, guest.id, body.gift_id);
          });
        } catch (error) { sqlConflict(error, 'Este presente já foi reservado ou você já possui uma reserva.'); }
        return send(await guestDetails(db, guest.id));
      }
    }
    throw new HttpError(404, 'Recurso não encontrado.');
  };
  return (req, res, url) => databaseRequest(db, () => handle(req, res, url));
}
