-- =====================================================================
-- GSM · Agenda aérea — acceso con contraseña y aprobación
-- ---------------------------------------------------------------------
-- Las cuentas se crean con la función Edge «cuentas» (correo @gsmsa.es +
-- contraseña), sin enviar correos. Para que nadie de fuera pueda ver los
-- datos con un correo inventado, cada cuenta nueva entra SIN ACCESO hasta
-- que un administrador la aprueba en «Equipo». La primera cuenta del
-- proyecto (o la de bootstrap_admin_email) es la del administrador y entra
-- directamente.
-- =====================================================================

alter table public.app_settings
  add column if not exists require_approval boolean not null default true;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_set    public.app_settings;
  v_role   text;
  v_active boolean;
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
  v_active := v_role = 'admin' or not v_set.require_approval;
  insert into public.profiles (id, email, full_name, role, active)
  values (new.id, lower(new.email),
          left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 80), v_role, v_active)
  on conflict (id) do nothing;
  insert into public.audit_log (user_id, user_email, action, entity, key, after)
  values (new.id, lower(new.email), 'user.signup', 'user', lower(new.email), jsonb_build_object('role', v_role, 'active', v_active));
  return new;
end $$;

-- Solo la usa la función Edge (rol service_role): número de cuentas que esperan aprobación.
create or replace function public.pending_signups()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.profiles where not active
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.pending_signups() from public, anon, authenticated;
grant execute on function public.pending_signups() to service_role;
