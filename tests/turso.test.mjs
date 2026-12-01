import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeTurso } from '../backend/turso.mjs';
import { createApp } from '../server.mjs';
import { hashToken, randomToken } from '../backend/security.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);

test('cliente libSQL: duas instâncias, configuração inicial, transações, importação e concorrência', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'convite-libsql-'));
  const db = await initializeTurso(createClient({ url: pathToFileURL(path.join(dir, 'db.sqlite')).href }));
  const second = await initializeTurso(createClient({ url: pathToFileURL(path.join(dir, 'db.sqlite')).href }));
  const setupToken = randomToken();
  await db.prepare('INSERT INTO admin_setup(token_hash,expires_at) VALUES(?,?)').run(hashToken(setupToken), Date.now() + 60000);
  const servers = [db, second].map(database => createApp({ db: database, origin: 'http://convite.test' }));
  for (const server of servers) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const server of servers) await new Promise(resolve => server.close(resolve));
    db.close(); second.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  });
  const call = async (route, { method = 'GET', body, raw, cookie = '', instance = 0 } = {}) => {
    const response = await fetch(`http://127.0.0.1:${servers[instance].address().port}/api${route}`, {
      method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Convite', cookie },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const setup = token => call('/admin/setup', { method: 'POST', body: { token, username: 'casal', password: 'senha-de-configuracao-segura' } });
  assert.equal((await setup('a'.repeat(43))).status, 403);
  assert.equal((await setup(setupToken)).status, 201);
  assert.equal((await setup(setupToken)).status, 403);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM admins').get()).n, 1);
  const login = await call('/admin/login', { method: 'POST', body: { username: 'casal', password: 'senha-de-configuracao-segura' } });
  assert.equal(login.status, 200);
  const admin = (route, options = {}) => call('/admin' + route, { ...options, cookie: login.cookie });
  const imported = await admin('/guests/import?format=csv', { method: 'POST', raw: Buffer.from('nome;acompanhantes\nAna Turso;1\nBia Turso;0') });
  assert.equal(imported.status, 201, JSON.stringify(imported.data));
  const duplicate = await admin('/guests/import?format=csv', { method: 'POST', raw: Buffer.from('nome\nNome Novo\nAna Turso') });
  assert.equal(duplicate.status, 409); assert.match(duplicate.data.error, /Linha 3/);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM guests').get()).n, 2);
  const gift = await admin('/gifts', { method: 'POST', body: { name: 'Presente Turso', price: '50,00' } });
  assert.equal(gift.status, 201);
  assert.equal((await admin('/gifts', { method: 'POST', body: { name: 'Outro Presente', price: '10' } })).status, 201);
  const state = (await admin('/overview')).data;
  const guests = [];
  for (const guest of state.guests) {
    const session = await call('/guest/session', { method: 'POST', body: { token: guest.access_token } });
    guests.push({ ...guest, cookie: session.cookie });
  }
  const rsvp = await call('/guest/rsvp', { method: 'PUT', cookie: guests[0].cookie, body: { status: 'confirmed', companions: ['João Acompanhante'] } });
  assert.equal(rsvp.status, 200); assert.deepEqual(rsvp.data.companions, ['João Acompanhante']);
  const results = await Promise.all(guests.map((guest, i) => call('/guest/reservation', { method: 'POST', cookie: guest.cookie, instance: i, body: { gift_id: gift.data.id } })));
  assert.deepEqual(results.map(r => r.status).sort(), [200,409], JSON.stringify(results.map(r => r.data)));
  const winner = guests[results.findIndex(r => r.status === 200)];
  const secondGift = state.gifts.find(g => g.id !== gift.data.id).id;
  assert.equal((await call('/guest/reservation', { method: 'POST', cookie: winner.cookie, body: { gift_id: secondGift } })).status, 409);
  assert.equal((await admin('/overview')).data.summary.reserved_gifts, 1);
  const catalog = await call('/gifts', { instance: 1 });
  assert.equal(catalog.status, 200);
  assert.equal(catalog.data.find(g => g.id === gift.data.id).status, 'reserved');
  assert.ok(catalog.data.every(g => !('guest_id' in g) && !('access_token' in g) && !('reserved_at' in g)));
  await assert.rejects(db.withTransaction(async tx => {
    await tx.prepare('DELETE FROM reservations').run();
    throw new Error('reverter');
  }));
  assert.equal((await db.prepare('SELECT count(*) AS n FROM reservations').get()).n, 1);
  await assert.rejects(db.batch([
    { sql: 'INSERT INTO gifts(name) VALUES(?)', args: ['Batch revertido'] },
    { sql: 'INSERT INTO reservations(guest_id,gift_id) VALUES(?,?)', args: [winner.id, gift.data.id] },
  ]));
  assert.equal((await db.prepare("SELECT count(*) AS n FROM gifts WHERE name='Batch revertido'").get()).n, 0);
});

test('build da Vercel publica apenas a interface e os assets permitidos', async () => {
  await execute(process.execPath, ['backend/build.mjs']);
  const files = await readdir('public');
  assert.deepEqual(files.sort(), ['admin.html','admin.js','assets','guest.js','index.html','script.js','style.css']);
  assert.ok((await readdir('public/assets')).every(file => !file.endsWith('.heic')));
});
