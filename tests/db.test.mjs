// Pruebas de la base de datos con PostgreSQL real (PGlite) y un entorno que imita Supabase:
// roles anon/authenticated, auth.users, auth.uid(), auth.jwt() y realtime.messages.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
const db = new PGlite();
const users = {};

const STUB = `
create role anon nologin; create role authenticated nologin; create role supabase_auth_admin nologin; create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'sub', '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
create schema realtime;
create table realtime.messages (id bigserial primary key, topic text, extension text, payload jsonb);
alter table realtime.messages enable row level security;
grant usage on schema realtime to authenticated; grant select, insert on realtime.messages to authenticated; grant usage on all sequences in schema realtime to authenticated;
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
grant execute on function realtime.topic() to authenticated;
create publication supabase_realtime;
`;

async function signup(email, meta = {}) {
  const r = await db.query('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id', [email, meta]);
  return { id: r.rows[0].id, email };
}
// Ejecuta SQL como un usuario autenticado (o anónimo) con RLS activa, como hace PostgREST.
async function as(user, sql, params = [], { role = 'authenticated', claims, topic } = {}) {
  return db.transaction(async (tx) => {
    const c = claims || (user ? { sub: user.id, email: user.email, role } : { role: 'anon' });
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(c)]);
    if (topic) await tx.query("select set_config('realtime.topic', $1, true)", [topic]);
    await tx.query(`set local role ${user ? role : 'anon'}`);
    return tx.query(sql, params);
  });
}
const rpc = async (u, fn, args = {}) => {
  const keys = Object.keys(args);
  const r = await as(u, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]));
  return r.rows[0].r;
};
const op = (o) => ({ e: 'BEA260001', t: 'X', c: 'QR', a: '157-12345675', o: 'BCN', d: 'KUL', s: '2026-12-03', l: '2026-12-04', lp: false, hs: '08:35', hl: '21:10', vu: 'QR138 / QR165', pz: 7, kg: 160, st: 'Activo', cl: 'CLIENTE PRUEBA', n: '', resp: null, ...o });

before(async () => {
  await db.exec(STUB);
  for (const f of MIGRATIONS) await db.exec(readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8'));
  // La migración se puede volver a ejecutar sin errores (idempotente).
  for (const f of MIGRATIONS) await db.exec(readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8'));
  users.ana = await signup('ana@gsmsa.es', { full_name: 'Ana Prueba' });
  users.luis = await signup('Luis@GSMSA.es');
  users.marta = await signup('marta@gsmsa.es');
});

test('registro: solo dominio @gsmsa.es; el primero es admin, el resto operador', async () => {
  for (const bad of ['alguien@gmail.com', 'x@gsmsa.es.evil.com', 'x@evilgsmsa.es', 'x@sub.gsmsa.es', '@gsmsa.es', 'x gsmsa.es']) {
    await assert.rejects(signup(bad), /Solo pueden registrarse cuentas @gsmsa\.es/, bad);
  }
  const p = (await db.query('select email, role, full_name, active from public.profiles order by created_at')).rows;
  assert.deepEqual(p.map((x) => [x.email, x.role, x.active]), [['ana@gsmsa.es', 'admin', true], ['luis@gsmsa.es', 'operador', false], ['marta@gsmsa.es', 'operador', false]]);
  assert.equal(p[0].full_name, 'Ana Prueba');
  users.luis.email = 'luis@gsmsa.es';
});

test('aprobación: las cuentas nuevas no ven nada hasta que un admin les da acceso', async () => {
  assert.equal((await rpc(users.luis, 'me')).active, false);
  assert.equal((await as(users.luis, 'select count(*)::int n from public.profiles')).rows[0].n, 0);
  await assert.rejects(rpc(users.luis, 'save_op', { p_op: op({ e: 'BEA900001' }), p_rev: 0 }), /no tiene permiso/);
  await assert.rejects(rpc(users.luis, 'admin_update_user', { p_id: users.luis.id, p_active: true }), /Solo un administrador/);
  // El admin ve las solicitudes; la función Edge (service_role) cuenta las pendientes.
  const pend = (await as(users.ana, 'select email from public.profiles where not active order by email')).rows.map((x) => x.email);
  assert.deepEqual(pend, ['luis@gsmsa.es', 'marta@gsmsa.es']);
  await assert.rejects(as(users.luis, 'select public.pending_signups()'), /permission denied/);
  assert.equal((await as(users.ana, 'select public.pending_signups() n', [], { role: 'service_role' })).rows[0].n, 2);
  for (const u of [users.luis, users.marta]) await rpc(users.ana, 'admin_update_user', { p_id: u.id, p_active: true });
  assert.equal((await rpc(users.luis, 'me')).active, true);
  const su = (await db.query("select after from public.audit_log where action = 'user.signup' and key = 'luis@gsmsa.es'")).rows[0].after;
  assert.deepEqual(su, { role: 'operador', active: false });
});

test('hook «before user created»: rechaza otros dominios con mensaje claro', async () => {
  const ok = await db.query("select public.hook_before_user_created($1) r", [{ user: { email: 'ana@gsmsa.es' } }]);
  assert.deepEqual(ok.rows[0].r, {});
  const ko = await db.query("select public.hook_before_user_created($1) r", [{ user: { email: 'ana@gmail.com' } }]);
  assert.equal(ko.rows[0].r.error.http_code, 403);
});

test('anónimo no lee ni escribe nada', async () => {
  await assert.rejects(as(null, 'select * from public.ops'), /permission denied/);
  await assert.rejects(as(null, 'select * from public.profiles'), /permission denied/);
  await assert.rejects(as(null, "select public.save_op('{}'::jsonb, 0)"), /permission denied/);
});

test('me() y set_my_name()', async () => {
  const m = await rpc(users.luis, 'me');
  assert.equal(m.role, 'operador'); assert.equal(m.active, true); assert.equal(m.allowed_domain, 'gsmsa.es');
  await rpc(users.luis, 'set_my_name', { p_name: '  Luis Prueba  ' });
  assert.equal((await rpc(users.luis, 'me')).full_name, 'Luis Prueba');
});

test('operador crea y edita; versión y conflicto entre dos compañeros', async () => {
  const r1 = await rpc(users.luis, 'save_op', { p_op: op({ resp: users.luis.id }), p_rev: 0 });
  assert.equal(r1.status, 'ok'); assert.equal(r1.item.rev, 1); assert.equal(r1.item.updated_by, users.luis.id);
  const dup = await rpc(users.ana, 'save_op', { p_op: op(), p_rev: 0 });
  assert.equal(dup.status, 'conflict'); assert.equal(dup.item.e, 'BEA260001');
  const r2 = await rpc(users.ana, 'save_op', { p_op: op({ l: '2026-12-05', n: 'retraso', resp: users.luis.id }), p_rev: 1 });
  assert.equal(r2.status, 'ok'); assert.equal(r2.item.rev, 2);
  const stale = await rpc(users.luis, 'save_op', { p_op: op({ cl: 'OTRO' }), p_rev: 1 });
  assert.equal(stale.status, 'conflict'); assert.equal(stale.item.rev, 2); assert.equal(stale.item.updated_by, users.ana.id);
  const rows = (await as(users.marta, 'select e, rev, l::text from public.ops')).rows;
  assert.deepEqual(rows, [{ e: 'BEA260001', rev: 2, l: '2026-12-05' }]);
  const aud = (await as(users.marta, "select action, fields, user_email from public.audit_log where entity='op' and key='BEA260001' order by id")).rows;
  assert.deepEqual(aud.map((x) => x.action), ['create', 'update']);
  assert.deepEqual(aud[1].fields, ['l', 'n']); assert.equal(aud[1].user_email, 'ana@gsmsa.es');
});

test('validaciones de la base de datos', async () => {
  for (const [bad, re] of [[{ e: 'bea1' }, /ops_e_check/], [{ e: 'BEA900001', a: '157-123' }, /ops_a_check/], [{ e: 'BEA900002', l: '2026-12-01' }, /ops_llegada_posterior/], [{ e: 'BEA900003', hs: '25:00' }, /ops_hs_check/], [{ e: 'BEA900004', t: 'Z' }, /ops_t_check/]]) {
    await assert.rejects(rpc(users.luis, 'save_op', { p_op: op(bad), p_rev: 0 }), re);
  }
  const low = await rpc(users.luis, 'save_op', { p_op: op({ e: 'bea900005', c: 'qr', o: 'bcn', d: 'doh' }), p_rev: 0 });
  assert.deepEqual([low.item.e, low.item.c, low.item.o, low.item.d], ['BEA900005', 'QR', 'BCN', 'DOH']);
});

test('lector: lee pero no escribe; usuario desactivado: no ve nada', async () => {
  await rpc(users.ana, 'admin_update_user', { p_id: users.marta.id, p_role: 'lector' });
  assert.ok((await as(users.marta, 'select count(*)::int n from public.ops')).rows[0].n >= 1);
  await assert.rejects(rpc(users.marta, 'save_op', { p_op: op({ e: 'BEA900010' }), p_rev: 0 }), /no tiene permiso/);
  await assert.rejects(rpc(users.marta, 'delete_op', { p_e: 'BEA260001', p_rev: 2 }), /no tiene permiso/);
  await assert.rejects(rpc(users.marta, 'admin_update_user', { p_id: users.marta.id, p_role: 'admin' }), /Solo un administrador/);
  await rpc(users.ana, 'admin_update_user', { p_id: users.marta.id, p_active: false });
  assert.equal((await as(users.marta, 'select count(*)::int n from public.ops')).rows[0].n, 0);
  assert.equal((await rpc(users.marta, 'me')).active, false);
  await rpc(users.ana, 'admin_update_user', { p_id: users.marta.id, p_active: true });
});

test('token con email de otro dominio o que no cuadra con el perfil: sin acceso', async () => {
  const claims = { sub: users.luis.id, email: 'luis@gmail.com', role: 'authenticated' };
  assert.equal((await as(users.luis, 'select count(*)::int n from public.ops', [], { claims })).rows[0].n, 0);
  await assert.rejects(as(users.luis, "select public.save_op($1, 0)", [op({ e: 'BEA900020' })], { claims }), /no tiene permiso/);
  await assert.rejects(db.query("update auth.users set email = 'luis@gmail.com' where id = $1", [users.luis.id]), /dominio corporativo/);
});

test('siempre queda al menos un administrador; traspaso de admin', async () => {
  await assert.rejects(rpc(users.ana, 'admin_update_user', { p_id: users.ana.id, p_role: 'operador' }), /last_admin/);
  await assert.rejects(rpc(users.ana, 'admin_update_user', { p_id: users.ana.id, p_active: false }), /last_admin/);
  await rpc(users.ana, 'admin_update_user', { p_id: users.luis.id, p_role: 'admin' });
  await rpc(users.ana, 'admin_update_user', { p_id: users.ana.id, p_role: 'operador' });
  assert.equal((await rpc(users.ana, 'me')).role, 'operador');
  await rpc(users.luis, 'admin_update_user', { p_id: users.ana.id, p_role: 'admin' });
  const aud = (await as(users.ana, "select count(*)::int n from public.audit_log where action = 'user.update'")).rows[0].n;
  assert.ok(aud >= 4);
});

test('importación: crea, actualiza conservando campos ausentes y reporta errores', async () => {
  const items = [
    { e: 'BIA260002', t: 'I', c: 'CA', a: '999-44444444', o: 'SZX', d: 'BCN', s: '2026-12-02', l: '2026-12-02', lp: true, st: 'Activo', cl: 'IMPORTADOR' },
    { e: 'BEA260001', t: 'X', c: 'QR', a: '157-12345675', o: 'BCN', d: 'KUL', s: '2026-12-03', l: '2026-12-04', st: 'Activo', cl: 'CLIENTE PRUEBA' },
    { e: 'MAL', t: 'X', s: '2026-12-03' },
  ];
  const r = await rpc(users.luis, 'import_ops', { p_items: items });
  assert.equal(r.created, 1); assert.equal(r.updated, 1); assert.equal(r.errors.length, 1); assert.equal(r.errors[0].e, 'MAL');
  const row = (await as(users.luis, "select n, hs, vu, pz, rev from public.ops where e = 'BEA260001'")).rows[0];
  assert.equal(row.n, 'retraso'); assert.equal(row.hs, '08:35'); assert.equal(row.vu, 'QR138 / QR165'); assert.equal(row.pz, 7); assert.equal(row.rev, 3);
  const via = (await as(users.ana, "select distinct via from public.audit_log where entity = 'op' and key in ('BIA260002') ")).rows;
  assert.deepEqual(via, [{ via: 'import' }]);
  await assert.rejects(rpc(users.luis, 'import_ops', { p_items: Array.from({ length: 2001 }, () => ({})) }), /2000/);
});

test('borrado con control de versión', async () => {
  const st = await rpc(users.luis, 'delete_op', { p_e: 'BEA900005', p_rev: 7 });
  assert.equal(st.status, 'conflict');
  assert.equal((await rpc(users.luis, 'delete_op', { p_e: 'BEA900005', p_rev: 1 })).status, 'ok');
  assert.equal((await rpc(users.luis, 'delete_op', { p_e: 'BEA900005', p_rev: 1 })).item, null);
  const a = (await as(users.ana, "select action from public.audit_log where key = 'BEA900005' order by id")).rows.map((x) => x.action);
  assert.deepEqual(a, ['create', 'delete']);
});

test('historial: inmutable; lectores ven solo expedientes, admin ve todo', async () => {
  await assert.rejects(db.query("update public.audit_log set action = 'x'"), /no se puede modificar/);
  await assert.rejects(db.query('delete from public.audit_log'), /no se puede modificar/);
  await assert.rejects(as(users.ana, "insert into public.audit_log (action, entity) values ('x', 'op')"), /permission denied/);
  await assert.rejects(as(users.ana, "select public._audit('x','op','k','{}',null,null)"), /permission denied/);
  await rpc(users.ana, 'admin_update_user', { p_id: users.marta.id, p_role: 'lector' });
  const lector = (await as(users.marta, 'select distinct entity from public.audit_log')).rows.map((x) => x.entity);
  assert.deepEqual(lector, ['op']);
  const admin = (await as(users.ana, 'select distinct entity from public.audit_log order by 1')).rows.map((x) => x.entity);
  assert.deepEqual(admin, ['op', 'user']);
});

test('ajustes: solo admin cambia el rol por defecto de los nuevos', async () => {
  await rpc(users.ana, 'admin_update_user', { p_id: users.luis.id, p_role: 'operador' }); // luis era admin tras el traspaso
  await assert.rejects(rpc(users.luis, 'admin_set_default_role', { p_role: 'lector' }), /Solo un administrador/);
  await rpc(users.ana, 'admin_set_default_role', { p_role: 'lector' });
  const nuevo = await signup('nuevo@gsmsa.es');
  const mn = await rpc(nuevo, 'me');
  assert.equal(mn.role, 'lector'); assert.equal(mn.active, false);
  await assert.rejects(rpc(users.ana, 'admin_set_default_role', { p_role: 'admin' }), /default_role_check/);
  await rpc(users.ana, 'admin_set_default_role', { p_role: 'operador' });
});

test('tiempo real: tablas publicadas y canal privado solo para miembros', async () => {
  const pub = (await db.query("select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1")).rows.map((x) => x.tablename);
  assert.deepEqual(pub, ['ops', 'profiles']);
  await as(users.luis, "insert into realtime.messages (topic, extension) values ('agenda:equipo', 'presence')", [], { topic: 'agenda:equipo' });
  await assert.rejects(as(users.luis, "insert into realtime.messages (topic, extension) values ('otro', 'presence')", [], { topic: 'otro' }), /row-level security/);
  const claims = { sub: users.luis.id, email: 'luis@gmail.com', role: 'authenticated' };
  await assert.rejects(as(users.luis, "insert into realtime.messages (topic, extension) values ('agenda:equipo', 'presence')", [], { topic: 'agenda:equipo', claims }), /row-level security/);
});

test('SharePoint: la sincronización solo escribe carpetas y conserva los perfiles y las fichas', async () => {
  const token = 'a'.repeat(64);
  const ref = 'BEA990500';
  const save = await rpc(users.ana, 'save_op', {p_op:op({e:ref, n:'Nota del operador'}),p_rev:0});
  const people = () => db.query('select id, active, role from public.profiles order by id').then(r=>r.rows);
  const before = await people();
  const file = {e:ref,t:'X',folder:'01_Preparación',stage:'prep',events:[]};
  const start = Date.now() - 150000;
  const receive = (rows, offset, secret = token) => rpc(null, 'gsm_receive', {
    p_token:secret, p_rows:JSON.stringify(rows), p_seen:new Date(start+offset).toISOString(), p_mode:'graph'
  });
  await assert.rejects(receive([file],0), /Credencial/);
  await db.query("update gsm_private.feed set token_hash=sha256(convert_to($1,'UTF8'))", [token]);
  await assert.rejects(receive([file],0,'b'.repeat(64)), /Credencial/);
  await assert.rejects(as(users.ana,'select * from gsm_private.feed'), /permission denied/);
  await assert.rejects(rpc(null,'gsm_folders'), /permission denied/);
  await assert.rejects(rpc(await signup('pendiente@gsmsa.es'),'gsm_folders'), /Sin acceso/);
  assert.equal(await receive([file],0), 'ok');
  const first = await rpc(users.ana,'gsm_folders');
  assert.equal(first.rows.length,1);
  assert.equal(await rpc(users.ana,'gsm_folders',{p_after:first.seen}),null);
  const moved = {...file,folder:'03_Pendiente FSU',stage:'fsu',events:[{k:'PICK',d:'2026-12-19',source:'order'}]};
  assert.equal(await receive([moved],1000), 'ok');
  assert.equal(await receive([file],500), 'old');
  assert.equal(await receive([moved],2000),'ok');
  const read = await rpc(users.luis,'gsm_folders');
  assert.equal(read.moves.length,2);
  assert.equal(read.rows[0].stage,'fsu');
  assert.equal(read.token_hash,undefined);
  await assert.rejects(receive([{...file,e:'incorrecto'}],2500), /no válidos/);
  assert.equal(await receive([],3000),'confirm');
  assert.equal((await rpc(users.luis,'gsm_folders')).rows.length,1);
  assert.equal(await receive([],4000),'ok');
  assert.equal((await rpc(users.luis,'gsm_folders')).rows.length,0);
  assert.deepEqual((await db.query('select n,rev from public.ops where e=$1',[ref])).rows,
    [{n:'Nota del operador',rev:save.item.rev}]);
  assert.deepEqual((await people()).filter(p=>before.some(x=>x.id===p.id)),before);
});
