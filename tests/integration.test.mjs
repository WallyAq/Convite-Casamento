import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';
import { openDatabase, transaction } from '../backend/db.mjs';
import { hashPassword, hashToken, randomToken } from '../backend/security.mjs';
import { parseCSV, parseImport } from '../backend/imports.mjs';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);

async function setup(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'convite-test-'));
  const filename = path.join(dir, 'test.sqlite');
  const db = openDatabase(filename);
  db.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)').run('casal', await hashPassword('senha-segura-de-teste'));
  const server = createApp({ db, origin: 'http://convite.test' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); await rm(dir, { recursive: true, force: true }); });
  const call = async (route, { method = 'GET', body, cookie = '', headers = {}, raw } = {}) => {
    const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Convite', cookie, ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    const text = await response.text(); let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
  };
  const login = await call('/api/admin/login', { method: 'POST', body: { username: 'casal', password: 'senha-segura-de-teste' } });
  assert.equal(login.status, 200);
  const admin = (route, options = {}) => call('/api/admin' + route, { ...options, cookie: login.cookie });
  const addGuest = async (name, max_companions = 1, phone = '') => {
    const result = await admin('/guests', { method: 'POST', body: { name, max_companions, phone } });
    assert.equal(result.status, 201);
    const guest = db.prepare('SELECT * FROM guests WHERE id=?').get(result.data.id);
    const session = await call('/api/guest/session', { method: 'POST', body: { token: guest.access_token } });
    assert.equal(session.status, 200);
    return { ...guest, cookie: session.cookie };
  };
  const addGift = async (name = 'Jogo de pratos', active = true) => {
    const result = await admin('/gifts', { method: 'POST', body: { name, active, price: '199,90' } });
    assert.equal(result.status, 201); return result.data.id;
  };
  return { db, filename, call, admin, addGuest, addGift, adminCookie: login.cookie };
}

test('autenticação, proteção administrativa, CSRF e arquivos privados', async t => {
  const { call, admin, db, adminCookie } = await setup(t);
  assert.equal((await call('/api/admin/overview')).status, 401);
  assert.equal((await call('/api/admin/guests', { method: 'POST', body: { name: 'Intruso' } })).status, 401);
  assert.equal((await call('/api/admin/login', { method: 'POST', body: { username: 'casal', password: 'errada' } })).status, 401);
  assert.notEqual(db.prepare('SELECT password_hash FROM admins').get().password_hash, 'senha-segura-de-teste');
  assert.equal((await admin('/guests', { method: 'POST', body: { name: 'Ana Maria' }, headers: { Origin: 'https://outro.site' } })).status, 403);
  assert.equal((await admin('/guests', { method: 'POST', body: { name: 'Ana Maria' }, headers: { 'X-Requested-With': '' } })).status, 403);
  for (const route of ['/data/convite.sqlite','/.env','/backend/db.mjs','/server.mjs','/package.json','/.git/config','/node_modules/read-excel-file/package.json']) assert.equal((await call(route)).status, 404, route);
  assert.equal((await call('/')).status, 200); assert.equal((await call('/admin')).status, 200);
  assert.equal((await call('/assets/frente.jpg')).status, 200);
  assert.equal((await admin('/logout', { method: 'POST', body: {} })).status, 200);
  assert.equal((await call('/api/admin/overview', { cookie: adminCookie })).status, 401);
});

test('limitação persistente de tentativas de login', async t => {
  const { call } = await setup(t);
  for (let i = 0; i < 10; i++) assert.equal((await call('/api/admin/login', { method: 'POST', body: { username: 'desconhecido', password: 'errada' } })).status, 401);
  assert.equal((await call('/api/admin/login', { method: 'POST', body: { username: 'casal', password: 'senha-segura-de-teste' } })).status, 429);
});

test('convidados: CRUD, duplicidades, limites, links individuais e revogação', async t => {
  const { admin, call, addGuest } = await setup(t);
  const ana = await addGuest('Ána Maria', 2, '(85) 99999-1234');
  assert.equal((await admin('/guests', { method: 'POST', body: { name: 'ana  maria' } })).status, 409);
  assert.equal((await admin('/guests', { method: 'POST', body: { name: 'Outra Pessoa', phone: '85999991234' } })).status, 409);
  assert.equal((await admin('/guests', { method: 'POST', body: { name: 'Outra Pessoa Internacional', phone: '+55 85 99999-1234' } })).status, 409);
  const international = await addGuest('Pessoa Internacional', 0, '+1 212 555 1234');
  assert.equal(international.phone, '+12125551234');
  assert.equal((await admin(`/guests/${international.id}`, { method: 'PUT', body: { name: international.name, phone: international.phone } })).status, 200);
  assert.equal((await admin('/guests', { method: 'POST', body: { name: 'Teste', max_companions: -1 } })).status, 400);
  assert.equal((await call('/api/guest/session', { method: 'POST', body: { token: 'a'.repeat(43) } })).status, 401);
  assert.equal((await call('/api/guest/me', { cookie: ana.cookie })).data.name, 'Ána Maria');
  const edit = await admin(`/guests/${ana.id}`, { method: 'PUT', body: { name: 'Ana Maria Silva', phone: ana.phone, max_companions: 3 } });
  assert.equal(edit.status, 200);
  const rotated = await admin(`/guests/${ana.id}/rotate-link`, { method: 'POST', body: {} });
  assert.equal(rotated.status, 200);
  assert.equal((await call('/api/guest/me', { cookie: ana.cookie })).status, 401);
  assert.equal((await call('/api/guest/session', { method: 'POST', body: { token: ana.access_token } })).status, 401);
  assert.equal((await admin(`/guests/${ana.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await admin(`/guests/${international.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await admin('/overview')).data.guests.length, 0);
});

test('RSVP: confirmação, recusa, atualização, acompanhantes e isolamento', async t => {
  const { call, admin, addGuest, db } = await setup(t);
  const ana = await addGuest('Ana Silva', 1), bia = await addGuest('Bia Silva', 0);
  const rsvp = body => call('/api/guest/rsvp', { method: 'PUT', cookie: ana.cookie, body });
  assert.equal((await rsvp({ status: 'confirmed', companions: [], expected_guest_id: bia.id })).status, 409);
  assert.equal((await rsvp({ status: 'confirmed', companions: ['João Silva','Pedro Silva'] })).status, 400);
  assert.equal((await rsvp({ status: 'confirmed', companions: [''] })).status, 400);
  const result = await rsvp({ status: 'confirmed', companions: ['João Silva'], guest_id: bia.id });
  assert.equal(result.status, 200); assert.deepEqual(result.data.companions, ['João Silva']);
  assert.equal((await call('/api/guest/me', { cookie: bia.cookie })).data.status, 'pending');
  assert.equal((await call('/api/guest/me', { cookie: ana.cookie })).data.phone, undefined);
  assert.equal((await admin('/overview')).data.summary.attendees, 2);
  assert.equal((await admin(`/guests/${ana.id}`, { method: 'PUT', body: { name: 'Ana Silva', max_companions: 0 } })).status, 409);
  assert.throws(() => db.prepare('INSERT INTO companions(guest_id,name) VALUES(?,?)').run(ana.id, 'Extra Silva'));
  assert.equal((await rsvp({ status: 'declined', companions: ['João Silva'] })).status, 400);
  assert.equal((await rsvp({ status: 'declined', companions: [] })).status, 200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM companions').get().n, 0);
  assert.equal((await admin('/overview')).data.summary.declined, 1);
  assert.equal((await rsvp({ status: 'confirmed', companions: [] })).status, 200);
});

test('reservas simultâneas: um vencedor, uma reserva por pessoa e restrições SQL', async t => {
  const { call, admin, addGuest, addGift, db } = await setup(t);
  const guests = await Promise.all(['Ana Silva','Bia Silva','Carlos Silva'].map(name => addGuest(name)));
  const gift = await addGift(), second = await addGift('Liquidificador');
  const results = await Promise.all(guests.map(g => call('/api/guest/reservation', { method: 'POST', cookie: g.cookie, body: { gift_id: gift } })));
  assert.deepEqual(results.map(r => r.status).sort(), [200,409,409]);
  const winner = guests[results.findIndex(r => r.status === 200)], other = guests.find(g => g.id !== winner.id);
  assert.equal((await call('/api/guest/reservation', { method: 'POST', cookie: winner.cookie, body: { gift_id: gift } })).status, 200);
  assert.equal((await call('/api/guest/reservation', { method: 'POST', cookie: winner.cookie, body: { gift_id: second } })).status, 409);
  assert.throws(() => db.prepare('INSERT INTO reservations(guest_id,gift_id) VALUES(?,?)').run(other.id, gift), /UNIQUE/);
  assert.throws(() => db.prepare('INSERT INTO reservations(guest_id,gift_id) VALUES(?,?)').run(winner.id, second), /UNIQUE/);
  const list = await call('/api/guest/gifts', { cookie: other.cookie });
  const reserved = list.data.find(g => g.id === gift);
  assert.equal(reserved.status, 'reserved'); assert.equal(reserved.guest_id, undefined); assert.equal(reserved.mine, false);
  assert.equal((await admin('/overview')).data.summary.reserved_gifts, 1);
  const inactive = await addGift('Inativo', false);
  assert.equal((await call('/api/guest/reservation', { method: 'POST', cookie: other.cookie, body: { gift_id: inactive } })).status, 409);
  assert.throws(() => db.prepare('INSERT INTO reservations(guest_id,gift_id) VALUES(?,?)').run(other.id, inactive), /indisponível/);
  assert.equal((await admin(`/gifts/${gift}/reservation`, { method: 'DELETE' })).status, 200);
  assert.equal((await call('/api/guest/reservation', { method: 'POST', cookie: other.cookie, body: { gift_id: gift } })).status, 200);
  await admin(`/guests/${other.id}`, { method: 'DELETE' });
  assert.equal(db.prepare('SELECT count(*) AS n FROM reservations').get().n, 0);
});

test('catálogo público mostra os presentes sem divulgar convidados e mantém reservas protegidas', async t => {
  const { call, addGuest, addGift } = await setup(t);
  const guest = await addGuest('Convidado Privado', 1, '85999990001');
  const id = await addGift('Presente Público');
  const list = await call('/api/gifts');
  assert.equal(list.status, 200);
  assert.equal(list.data[0].name, 'Presente Público');
  assert.equal(list.data[0].status, 'available');
  assert.deepEqual(Object.keys(list.data[0]).sort(), ['description','external_url','id','image_url','name','price_cents','status']);
  assert.ok(!JSON.stringify(list.data).includes(guest.access_token));
  assert.equal((await call('/api/guest/reservation', { method: 'POST', body: { gift_id: id } })).status, 401);
  assert.equal((await call('/api/guest/rsvp', { method: 'PUT', body: { status: 'confirmed', companions: [] } })).status, 401);
  assert.equal((await call('/api/guest/reservation', { method: 'POST', cookie: guest.cookie, body: { gift_id: id } })).status, 200);
  const updated = await call('/api/gifts');
  assert.equal(updated.data[0].status, 'reserved');
  assert.deepEqual(Object.keys(updated.data[0]).sort(), Object.keys(list.data[0]).sort());
});

test('presentes: CRUD, preço, URLs seguras, ativação e configurações', async t => {
  const { admin, call, addGift } = await setup(t);
  const id = await addGift();
  assert.equal((await admin('/overview')).data.gifts[0].price_cents, 19990);
  for (const body of [{ name: 'Inválido', price: '-1' }, { name: 'Inválido', price: 'abc' }, { name: 'Inválido', image_url: 'javascript:alert(1)' }, { name: 'Inválido', external_url: 'data:text/html,test' }]) {
    assert.equal((await admin('/gifts', { method: 'POST', body })).status, 400);
  }
  assert.equal((await admin(`/gifts/${id}`, { method: 'PUT', body: { name: 'Presente editado', active: false, price: '0' } })).status, 200);
  assert.equal((await admin('/overview')).data.gifts[0].status, 'unavailable');
  assert.equal((await admin('/settings', { method: 'PUT', body: { couple_name: 'Bianca e Enderson', whatsapp: '5585999999999' } })).status, 200);
  assert.equal((await call('/api/settings')).data.whatsapp, '5585999999999');
  assert.equal((await admin('/settings', { method: 'PUT', body: { couple_name: 'Casal', whatsapp: 'abc' } })).status, 400);
  assert.equal((await admin(`/gifts/${id}`, { method: 'DELETE' })).status, 200);
});

test('CSV: aspas, UTF-8, cabeçalhos, limites e importação atômica', async t => {
  const { admin, db } = await setup(t);
  assert.deepEqual(parseCSV('nome,descricao\r\n"Pratos, brancos","linha 1\nlinha 2"\r\n'), [['nome','descricao'],['Pratos, brancos','linha 1\nlinha 2']]);
  const importCSV = (kind, csv) => admin(`/${kind}/import?format=csv`, { method: 'POST', raw: Buffer.from(csv) });
  const valid = await importCSV('guests', '\uFEFFnome;telefone;acompanhantes\r\nAna Silva;85999991234;2\r\nBia Silva;;0');
  assert.equal(valid.status, 201); assert.equal(valid.data.imported, 2);
  const duplicate = await importCSV('guests', 'nome;telefone;acompanhantes\nCarlos Silva;;0\nAna Silva;;1');
  assert.equal(duplicate.status, 409); assert.match(duplicate.data.error, /Linha 3/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM guests WHERE name='Carlos Silva'").get().n, 0);
  assert.equal((await importCSV('guests', 'nome;acompanhantes\nTeste;21')).status, 400);
  assert.equal((await importCSV('guests', 'nome;coluna_desconhecida\nTeste;1')).status, 400);
  assert.equal((await importCSV('guests', 'nome\n"aspas abertas')).status, 400);
  const gifts = await importCSV('gifts', 'nome;descricao;valor;ativo\nPratos;Descrição;199,90;sim\nCopos;;;não');
  assert.equal(gifts.status, 201);
  assert.equal(db.prepare("SELECT active FROM gifts WHERE name='Copos'").get().active, 0);
  assert.equal((await importCSV('gifts', 'nome;imagem\nTeste;https://example.com/image.jpg')).status, 400);
  assert.equal((await importCSV('gifts', 'nome;valor\nTeste;abc')).status, 400);
  assert.equal((await importCSV('guests', 'nome\n' + 'Teste\n'.repeat(1001))).status, 400);
  assert.equal((await importCSV('guests', 'x'.repeat(2 * 1024 * 1024 + 1))).status, 413);
});

test('Excel .xlsx: importação da primeira aba e rejeição de arquivos inválidos', async t => {
  const { admin } = await setup(t);
  const buffer = await readFile(new URL('./fixtures/convidados.xlsx', import.meta.url));
  const result = await admin('/guests/import?format=xlsx', { method: 'POST', raw: buffer });
  assert.equal(result.status, 201, JSON.stringify(result.data)); assert.equal(result.data.imported, 2);
  assert.equal((await admin('/overview')).data.guests[0].name, 'Ana Excel');
  assert.equal((await admin('/guests/import?format=xlsx', { method: 'POST', raw: Buffer.from('not xlsx') })).status, 400);
});

test('persistência em disco e rollback completo de transações', async t => {
  const { db, filename, addGuest } = await setup(t);
  const guest = await addGuest('Persistente Silva');
  const secondConnection = openDatabase(filename);
  assert.equal(secondConnection.prepare('SELECT name FROM guests WHERE id=?').get(guest.id).name, 'Persistente Silva');
  secondConnection.close();
  assert.throws(() => transaction(db, () => { db.prepare('DELETE FROM guests WHERE id=?').run(guest.id); throw new Error('rollback'); }));
  assert.ok(db.prepare('SELECT id FROM guests WHERE id=?').get(guest.id));
});

test('cookies seguros em produção e cabeçalhos de privacidade', async t => {
  const db = openDatabase(':memory:');
  db.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)').run('casal', await hashPassword('senha-segura-de-teste'));
  const server = createApp({ db, production: true, origin: 'https://casamento.test' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Convite', Origin: 'https://casamento.test' },
    body: JSON.stringify({ username: 'casal', password: 'senha-segura-de-teste' }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=43200; Secure/);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer'); assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('comandos reais: criar/redefinir administrador e backup consistente restaurável', async t => {
  const { db, filename, addGuest } = await setup(t);
  await addGuest('Nome Preservado');
  const env = { ...process.env, DATABASE_PATH: filename, ADMIN_USERNAME: 'novo-admin', ADMIN_PASSWORD: 'senha-forte-de-provisionamento' };
  await execute(process.execPath, ['backend/create-admin.mjs'], { env });
  const admin = db.prepare('SELECT * FROM admins WHERE username=?').get('novo-admin');
  assert.match(admin.password_hash, /^scrypt:/);
  db.prepare('INSERT INTO sessions(token_hash,admin_id,expires_at) VALUES(?,?,?)').run('fake-hash', admin.id, Date.now() + 60000);
  await execute(process.execPath, ['backend/create-admin.mjs'], { env: { ...env, ADMIN_PASSWORD: 'outra-senha-forte-de-provisionamento' } });
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions WHERE admin_id=?').get(admin.id).n, 0);
  assert.notEqual(db.prepare('SELECT password_hash FROM admins WHERE id=?').get(admin.id).password_hash, admin.password_hash);
  const target = path.join(path.dirname(filename), 'backup.sqlite');
  await execute(process.execPath, ['backend/backup.mjs', target], { env });
  const restored = openDatabase(target);
  assert.equal(restored.prepare('SELECT name FROM guests').get().name, 'Nome Preservado');
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  restored.close();
  await assert.rejects(execute(process.execPath, ['backend/backup.mjs', target], { env }));
});

test('primeira conta com hash no ambiente, espaços de configuração e uso único', async t => {
  const db = openDatabase(':memory:');
  const token = randomToken();
  const server = createApp({ db, setupHash: ` ${hashToken(token)}\r\n`, setupExpires: `${Date.now() + 60000}\n`, origin: 'http://convite.test' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const setup = password => fetch(`http://127.0.0.1:${server.address().port}/api/admin/setup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Convite' },
    body: JSON.stringify({ token, username: 'casal', password }),
  });
  assert.equal((await setup('curta')).status, 400);
  assert.equal(db.prepare('SELECT count(*) AS n FROM admins').get().n, 0);
  assert.equal((await setup('senha-segura-do-casal')).status, 201);
  assert.equal((await setup('outra-senha-segura')).status, 409);
  assert.equal(db.prepare('SELECT count(*) AS n FROM admins').get().n, 1);
});
