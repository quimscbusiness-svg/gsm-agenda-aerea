-- =====================================================================
-- GSM · Agenda aérea — base de datos (Supabase / PostgreSQL)
-- ---------------------------------------------------------------------
-- · Acceso solo para cuentas del dominio corporativo (@gsmsa.es).
-- · Roles: admin · operador · lector. Siempre queda al menos un admin.
-- · Expedientes con versión (rev) para detectar ediciones simultáneas.
-- · Escrituras solo mediante funciones (RPC) que comprueban permisos.
-- · Historial de cambios inmutable (audit_log).
-- · Tiempo real: tablas ops y profiles publicadas en supabase_realtime.
-- Ejecutar UNA vez en el SQL Editor de Supabase (o con `supabase db push`).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Ajustes generales (una sola fila)
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  id                    smallint primary key default 1 check (id = 1),
  allowed_domain        text not null default 'gsmsa.es' check (allowed_domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  bootstrap_admin_email text not null default '',
  default_role          text not null default 'operador' check (default_role in ('operador', 'lector')),
  updated_at            timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Perfiles (uno por usuario de Supabase Auth)
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text not null unique,
  full_name    text not null default '' check (char_length(full_name) <= 80),
  role         text not null default 'operador' check (role in ('admin', 'operador', 'lector')),
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz
);
alter table public.profiles enable row level security;

-- ---------------------------------------------------------------------
-- 2. Expedientes
-- ---------------------------------------------------------------------
create table if not exists public.ops (
  e          text primary key check (e ~ '^[A-Z]{2,5}[0-9]{4,9}$'),
  t          text not null check (t in ('X', 'I', 'C')),
  c          text not null default '' check (c ~ '^([A-Z0-9]{2})?$'),
  a          text not null default '' check (a ~ '^([0-9]{3}-[0-9]{8})?$'),
  o          text not null default '' check (o ~ '^([A-Z]{3})?$'),
  d          text not null default '' check (d ~ '^([A-Z]{3})?$'),
  s          date not null,
  l          date not null,
  lp         boolean not null default false,
  hs         text not null default '' check (hs ~ '^(([01][0-9]|2[0-3]):[0-5][0-9])?$'),
  hl         text not null default '' check (hl ~ '^(([01][0-9]|2[0-3]):[0-5][0-9])?$'),
  vu         text not null default '' check (char_length(vu) <= 80),
  pz         integer check (pz is null or pz between 0 and 100000),
  kg         numeric(10, 2) check (kg is null or kg between 0 and 1000000),
  st         text not null default 'Activo' check (st in ('Activo', 'Ultimado', 'Cancelado')),
  cl         text not null default '' check (char_length(cl) <= 160),
  n          text not null default '' check (char_length(n) <= 2000),
  resp       uuid references public.profiles (id) on delete set null,
  rev        integer not null default 1,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint ops_llegada_posterior check (l >= s)
);
create index if not exists ops_s_idx on public.ops (s);
create index if not exists ops_l_idx on public.ops (l);
create index if not exists ops_resp_idx on public.ops (resp);
alter table public.ops enable row level security;

-- ---------------------------------------------------------------------
-- 3. Historial de cambios (solo inserción)
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  user_id    uuid,
  user_email text,
  action     text not null,
  entity     text not null,
  key        text,
  via        text not null default 'web',
  fields     text[] not null default '{}',
  before     jsonb,
  after      jsonb
);
create index if not exists audit_entity_key_idx on public.audit_log (entity, key, at desc);
create index if not exists audit_at_idx on public.audit_log (at desc);
alter table public.audit_log enable row level security;

-- ---------------------------------------------------------------------
-- 4. Funciones de ayuda (permisos)
-- ---------------------------------------------------------------------
create or replace function public.email_allowed(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_email, '') <> ''
     and lower(p_email) ~ ('^[^@[:space:]]+@' || replace(s.allowed_domain, '.', '\.') || '$')
  from public.app_settings s where s.id = 1
$$;

-- Rol efectivo del usuario de la petición: null si no es miembro activo del dominio.
create or replace function public.member_role()
returns text language sql stable security definer set search_path = '' as $$
  select p.role
  from public.profiles p
  where p.id = auth.uid()
    and p.active
    and public.email_allowed(auth.jwt() ->> 'email')
    and lower(auth.jwt() ->> 'email') = p.email
$$;
create or replace function public.is_member() returns boolean language sql stable security definer set search_path = '' as $$ select public.member_role() is not null $$;
create or replace function public.can_write() returns boolean language sql stable security definer set search_path = '' as $$ select coalesce(public.member_role() in ('admin', 'operador'), false) $$;
create or replace function public.is_admin()  returns boolean language sql stable security definer set search_path = '' as $$ select coalesce(public.member_role() = 'admin', false) $$;

create or replace function public._audit(p_action text, p_entity text, p_key text, p_fields text[], p_before jsonb, p_after jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (user_id, user_email, action, entity, key, via, fields, before, after)
  values (auth.uid(), lower(auth.jwt() ->> 'email'), p_action, p_entity, p_key,
          coalesce(nullif(current_setting('gsm.via', true), ''), 'web'), coalesce(p_fields, '{}'), p_before, p_after);
end $$;

-- ---------------------------------------------------------------------
-- 5. Alta de usuarios: solo dominio permitido; perfil automático
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_set  public.app_settings;
  v_role text;
begin
  select * into v_set from public.app_settings where id = 1;
  if not public.email_allowed(new.email) then
    raise exception 'Solo pueden registrarse cuentas @%', v_set.allowed_domain using errcode = '42501';
  end if;
  v_role := v_set.default_role;
  if (v_set.bootstrap_admin_email <> '' and lower(new.email) = lower(v_set.bootstrap_admin_email))
     or (v_set.bootstrap_admin_email = '' and not exists (select 1 from public.profiles where role = 'admin')) then
    v_role := 'admin';
  end if;
  insert into public.profiles (id, email, full_name, role)
  values (new.id, lower(new.email),
          left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''), 80), v_role)
  on conflict (id) do nothing;
  insert into public.audit_log (user_id, user_email, action, entity, key, after)
  values (new.id, lower(new.email), 'user.signup', 'user', lower(new.email), jsonb_build_object('role', v_role));
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Nadie puede cambiar su email a uno de fuera del dominio.
create or replace function public.guard_user_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email then
    if not public.email_allowed(new.email) then
      raise exception 'El correo tiene que ser del dominio corporativo' using errcode = '42501';
    end if;
    update public.profiles set email = lower(new.email) where id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_email on auth.users;
create trigger on_auth_user_email before update of email on auth.users
  for each row execute function public.guard_user_email();

-- Hook opcional «Before User Created» (Auth > Hooks): mensaje de error claro.
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if public.email_allowed(event -> 'user' ->> 'email') then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Solo pueden registrarse cuentas @' || (select allowed_domain from public.app_settings where id = 1)));
end $$;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Siempre al menos un administrador activo
-- ---------------------------------------------------------------------
create or replace function public.guard_last_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'admin' and old.active
     and (tg_op = 'DELETE' or not (new.role = 'admin' and new.active))
     and not exists (select 1 from public.profiles p where p.id <> old.id and p.role = 'admin' and p.active) then
    raise exception 'last_admin: debe quedar al menos un administrador activo' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists profiles_last_admin on public.profiles;
create trigger profiles_last_admin before update or delete on public.profiles
  for each row execute function public.guard_last_admin();

-- ---------------------------------------------------------------------
-- 7. Expedientes: normalización, versión y auditoría automáticas
-- ---------------------------------------------------------------------
create or replace function public.ops_before_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.e := upper(btrim(new.e));
  new.c := upper(btrim(coalesce(new.c, '')));
  new.o := upper(btrim(coalesce(new.o, '')));
  new.d := upper(btrim(coalesce(new.d, '')));
  new.a := btrim(coalesce(new.a, ''));
  new.cl := btrim(coalesce(new.cl, ''));
  new.vu := btrim(coalesce(new.vu, ''));
  new.n := btrim(coalesce(new.n, ''));
  if tg_op = 'INSERT' then
    new.rev := 1;
    new.created_at := now();
    new.created_by := auth.uid();
  else
    if new.e <> old.e then
      raise exception 'No se puede cambiar el número de expediente' using errcode = '22023';
    end if;
    new.rev := old.rev + 1;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists ops_before_write on public.ops;
create trigger ops_before_write before insert or update on public.ops
  for each row execute function public.ops_before_write();

create or replace function public.ops_after_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - '{rev,created_at,created_by,updated_at,updated_by}'::text[] end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - '{rev,created_at,created_by,updated_at,updated_by}'::text[] end;
  v_fields text[];
begin
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(k order by k), '{}') into v_fields
    from jsonb_object_keys(v_new) k where v_new -> k is distinct from v_old -> k;
    if cardinality(v_fields) = 0 then return null; end if;
  end if;
  perform public._audit(lower(case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end),
                        'op', coalesce(new.e, old.e), v_fields, v_old, v_new);
  return null;
end $$;
drop trigger if exists ops_after_write on public.ops;
create trigger ops_after_write after insert or update or delete on public.ops
  for each row execute function public.ops_after_write();

-- El historial no se puede modificar ni borrar.
create or replace function public.audit_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'El historial de cambios no se puede modificar' using errcode = '42501';
end $$;
drop trigger if exists audit_no_update on public.audit_log;
create trigger audit_no_update before update or delete on public.audit_log
  for each row execute function public.audit_immutable();

-- ---------------------------------------------------------------------
-- 8. Permisos de lectura (RLS). Las escrituras van por RPC.
-- ---------------------------------------------------------------------
revoke all on public.ops, public.profiles, public.audit_log from anon, authenticated;
grant select on public.ops, public.profiles, public.audit_log to authenticated;

drop policy if exists ops_read on public.ops;
create policy ops_read on public.ops for select to authenticated using (public.is_member());

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (public.is_member());

drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated
  using (public.is_admin() or (entity = 'op' and public.is_member()));

-- ---------------------------------------------------------------------
-- 9. RPC: sesión
-- ---------------------------------------------------------------------
create or replace function public.me()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_p   public.profiles;
  v_set public.app_settings;
begin
  if auth.uid() is null then return null; end if;
  select * into v_set from public.app_settings where id = 1;
  select * into v_p from public.profiles where id = auth.uid();
  if v_p.id is null then return null; end if;
  if v_p.active and (v_p.last_seen_at is null or v_p.last_seen_at < now() - interval '8 hours') then
    perform public._audit('login', 'user', v_p.email, '{}', null, null);
  end if;
  if v_p.last_seen_at is null or v_p.last_seen_at < now() - interval '5 minutes' then
    update public.profiles set last_seen_at = now() where id = v_p.id;
  end if;
  return jsonb_build_object(
    'id', v_p.id, 'email', v_p.email, 'full_name', v_p.full_name, 'role', v_p.role,
    'active', v_p.active and public.email_allowed(auth.jwt() ->> 'email'),
    'allowed_domain', v_set.allowed_domain, 'default_role', v_set.default_role,
    'server_time', now());
end $$;

create or replace function public.set_my_name(p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sin sesión' using errcode = '42501'; end if;
  update public.profiles set full_name = left(btrim(coalesce(p_name, '')), 80) where id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- 10. RPC: expedientes
-- ---------------------------------------------------------------------
-- Guarda un expediente. p_rev = 0 → alta; p_rev = N → edición solo si la versión actual es N.
-- Devuelve {"status":"ok","item":{…}} o {"status":"conflict","item":<versión actual o null>}.
create or replace function public.save_op(p_op jsonb, p_rev integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_e   text := upper(btrim(coalesce(p_op ->> 'e', '')));
  v_cur public.ops;
  v_new public.ops;
  v_row public.ops;
begin
  if not public.can_write() then
    raise exception 'Tu usuario no tiene permiso para editar' using errcode = '42501';
  end if;
  p_op := p_op - '{rev,created_at,created_by,updated_at,updated_by}'::text[];
  if coalesce(p_rev, 0) = 0 then
    v_new := jsonb_populate_record(null::public.ops, p_op);
    begin
      insert into public.ops (e, t, c, a, o, d, s, l, lp, hs, hl, vu, pz, kg, st, cl, n, resp)
      values (v_e, v_new.t, coalesce(v_new.c, ''), coalesce(v_new.a, ''), coalesce(v_new.o, ''), coalesce(v_new.d, ''),
              v_new.s, coalesce(v_new.l, v_new.s), coalesce(v_new.lp, false), coalesce(v_new.hs, ''), coalesce(v_new.hl, ''),
              coalesce(v_new.vu, ''), v_new.pz, v_new.kg, coalesce(v_new.st, 'Activo'), coalesce(v_new.cl, ''),
              coalesce(v_new.n, ''), v_new.resp)
      returning * into v_row;
    exception when unique_violation then
      select * into v_cur from public.ops where e = v_e;
      return jsonb_build_object('status', 'conflict', 'item', to_jsonb(v_cur));
    end;
  else
    select * into v_cur from public.ops where e = v_e for update;
    if v_cur.e is null or v_cur.rev is distinct from p_rev then
      return jsonb_build_object('status', 'conflict', 'item', case when v_cur.e is null then null else to_jsonb(v_cur) end);
    end if;
    v_new := jsonb_populate_record(v_cur, p_op);
    update public.ops set
      t = v_new.t, c = coalesce(v_new.c, ''), a = coalesce(v_new.a, ''), o = coalesce(v_new.o, ''), d = coalesce(v_new.d, ''),
      s = v_new.s, l = coalesce(v_new.l, v_new.s), lp = coalesce(v_new.lp, false), hs = coalesce(v_new.hs, ''),
      hl = coalesce(v_new.hl, ''), vu = coalesce(v_new.vu, ''), pz = v_new.pz, kg = v_new.kg,
      st = coalesce(v_new.st, 'Activo'), cl = coalesce(v_new.cl, ''), n = coalesce(v_new.n, ''), resp = v_new.resp
    where e = v_e
    returning * into v_row;
  end if;
  return jsonb_build_object('status', 'ok', 'item', to_jsonb(v_row));
end $$;

create or replace function public.delete_op(p_e text, p_rev integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cur public.ops;
begin
  if not public.can_write() then
    raise exception 'Tu usuario no tiene permiso para eliminar' using errcode = '42501';
  end if;
  select * into v_cur from public.ops where e = upper(btrim(p_e)) for update;
  if v_cur.e is null or v_cur.rev is distinct from p_rev then
    return jsonb_build_object('status', 'conflict', 'item', case when v_cur.e is null then null else to_jsonb(v_cur) end);
  end if;
  delete from public.ops where e = v_cur.e;
  return jsonb_build_object('status', 'ok');
end $$;

-- Importación masiva (CSV): alta o actualización por expediente. Los campos que no
-- vienen se conservan. Devuelve {"created":n,"updated":n,"errors":[{"e","error"}]}.
create or replace function public.import_ops(p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_e    text;
  v_cur  public.ops;
  v_new  public.ops;
  v_c    integer := 0;
  v_u    integer := 0;
  v_errs jsonb := '[]'::jsonb;
begin
  if not public.can_write() then
    raise exception 'Tu usuario no tiene permiso para importar' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 2000 then
    raise exception 'Envía como máximo 2000 expedientes por importación' using errcode = '22023';
  end if;
  perform set_config('gsm.via', 'import', true);
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_e := upper(btrim(coalesce(v_item ->> 'e', '')));
    v_item := v_item - '{rev,created_at,created_by,updated_at,updated_by}'::text[];
    begin
      select * into v_cur from public.ops where e = v_e for update;
      if v_cur.e is not null then
        v_new := jsonb_populate_record(v_cur, v_item);
        update public.ops set
          t = v_new.t, c = coalesce(v_new.c, ''), a = coalesce(v_new.a, ''), o = coalesce(v_new.o, ''), d = coalesce(v_new.d, ''),
          s = v_new.s, l = coalesce(v_new.l, v_new.s), lp = coalesce(v_new.lp, false), hs = coalesce(v_new.hs, ''),
          hl = coalesce(v_new.hl, ''), vu = coalesce(v_new.vu, ''), pz = v_new.pz, kg = v_new.kg,
          st = coalesce(v_new.st, 'Activo'), cl = coalesce(v_new.cl, ''), n = coalesce(v_new.n, ''), resp = v_new.resp
        where e = v_e;
        v_u := v_u + 1;
      else
        v_new := jsonb_populate_record(null::public.ops, v_item);
        insert into public.ops (e, t, c, a, o, d, s, l, lp, hs, hl, vu, pz, kg, st, cl, n, resp)
        values (v_e, v_new.t, coalesce(v_new.c, ''), coalesce(v_new.a, ''), coalesce(v_new.o, ''), coalesce(v_new.d, ''),
                v_new.s, coalesce(v_new.l, v_new.s), coalesce(v_new.lp, false), coalesce(v_new.hs, ''), coalesce(v_new.hl, ''),
                coalesce(v_new.vu, ''), v_new.pz, v_new.kg, coalesce(v_new.st, 'Activo'), coalesce(v_new.cl, ''),
                coalesce(v_new.n, ''), v_new.resp);
        v_c := v_c + 1;
      end if;
    exception when others then
      v_errs := v_errs || jsonb_build_object('e', v_e, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('created', v_c, 'updated', v_u, 'errors', v_errs);
end $$;

-- ---------------------------------------------------------------------
-- 11. RPC: administración
-- ---------------------------------------------------------------------
create or replace function public.admin_update_user(p_id uuid, p_role text default null, p_active boolean default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old public.profiles;
  v_new public.profiles;
  v_fields text[] := '{}';
begin
  if not public.is_admin() then
    raise exception 'Solo un administrador puede cambiar usuarios' using errcode = '42501';
  end if;
  if p_role is not null and p_role not in ('admin', 'operador', 'lector') then
    raise exception 'Rol no válido' using errcode = '22023';
  end if;
  select * into v_old from public.profiles where id = p_id;
  if v_old.id is null then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
  update public.profiles set
    role = coalesce(p_role, role),
    active = coalesce(p_active, active),
    full_name = coalesce(left(btrim(p_name), 80), full_name)
  where id = p_id
  returning * into v_new;
  if v_new.role <> v_old.role then v_fields := array_append(v_fields, 'role'); end if;
  if v_new.active <> v_old.active then v_fields := array_append(v_fields, 'active'); end if;
  if v_new.full_name <> v_old.full_name then v_fields := array_append(v_fields, 'full_name'); end if;
  if cardinality(v_fields) > 0 then
    perform public._audit('user.update', 'user', v_new.email, v_fields,
      jsonb_build_object('role', v_old.role, 'active', v_old.active, 'full_name', v_old.full_name),
      jsonb_build_object('role', v_new.role, 'active', v_new.active, 'full_name', v_new.full_name));
  end if;
  return to_jsonb(v_new);
end $$;

create or replace function public.admin_set_default_role(p_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Solo un administrador puede cambiar los ajustes' using errcode = '42501';
  end if;
  update public.app_settings set default_role = p_role, updated_at = now() where id = 1;
  perform public._audit('settings.update', 'settings', 'default_role', '{default_role}', null, jsonb_build_object('default_role', p_role));
end $$;

-- ---------------------------------------------------------------------
-- 12. Permisos de ejecución
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.me(), public.set_my_name(text),
  public.save_op(jsonb, integer), public.delete_op(text, integer), public.import_ops(jsonb),
  public.admin_update_user(uuid, text, boolean, text), public.admin_set_default_role(text),
  public.is_member(), public.can_write(), public.is_admin(), public.member_role(), public.email_allowed(text)
to authenticated;
revoke execute on function public._audit(text, text, text, text[], jsonb, jsonb) from authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- ---------------------------------------------------------------------
-- 13. Tiempo real
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ops') then
      alter publication supabase_realtime add table public.ops;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles') then
      alter publication supabase_realtime add table public.profiles;
    end if;
  end if;
end $$;

-- Canal privado «agenda:equipo» (presencia + cambios): solo miembros.
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists gsm_equipo_leer on realtime.messages';
    execute 'drop policy if exists gsm_equipo_escribir on realtime.messages';
    execute $p$create policy gsm_equipo_leer on realtime.messages for select to authenticated
              using (public.is_member() and (select realtime.topic()) = 'agenda:equipo')$p$;
    execute $p$create policy gsm_equipo_escribir on realtime.messages for insert to authenticated
              with check (public.is_member() and (select realtime.topic()) = 'agenda:equipo')$p$;
  end if;
end $$;
