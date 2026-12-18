-- Integración aditiva. El lector solo puede sustituir la foto de las carpetas.
create schema if not exists gsm_private;
revoke all on schema gsm_private from public, anon, authenticated;
create table if not exists gsm_private.feed (
    id boolean primary key default true check(id),
    token_hash bytea,
    seen timestamptz,
    source text check (source in ('graph','onedrive')),
    items jsonb not null default '[]',
    candidate jsonb,
    attempt timestamptz
);
alter table gsm_private.feed enable row level security;
revoke all on gsm_private.feed from public, anon, authenticated;
insert into gsm_private.feed(id) values (true) on conflict do nothing;

create table if not exists gsm_private.moves (
    ref text not null,
    observed timestamptz not null,
    locations jsonb not null,
    primary key(ref, observed)
);
alter table gsm_private.moves enable row level security;
revoke all on gsm_private.moves from public, anon, authenticated;

create or replace function public.gsm_receive(p_token text, p_rows jsonb, p_seen timestamptz, p_mode text)
returns text language plpgsql security definer set search_path = '' as $$
declare
    prev gsm_private.feed%rowtype;
    fingerprint jsonb;
begin
    if p_token is null or length(p_token) <> 64 then raise exception 'Credencial no válida'; end if;
    select * into prev from gsm_private.feed
    where id and token_hash = sha256(convert_to(p_token,'UTF8')) for update;
    if not found then raise exception 'Credencial no válida'; end if;
    if p_seen is null or p_seen > now() + interval '2 minutes' or p_seen < now() - interval '20 minutes'
        or p_mode is null or p_mode not in ('onedrive','graph') then raise exception 'Lectura no válida'; end if;
    if p_seen <= prev.attempt then return 'old'; end if;
    if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000
        or octet_length(p_rows::text) > 4000000 then raise exception 'Lote no válido'; end if;
    if exists (
        select 1 from jsonb_array_elements(p_rows) r where
          coalesce(r->>'e','') !~ '^[A-Z]{2,5}[0-9]{4,9}$' or coalesce(r->>'t','') not in ('X','I')
          or coalesce(r->>'stage','') !~ '^[a-z]{2,20}$'
          or jsonb_typeof(r->'folder') is distinct from 'string' or length(r->>'folder') > 80
          or jsonb_typeof(r->'events') is distinct from 'array'
          or coalesce(r->>'o','') !~ '^([A-Z]{3})?$' or coalesce(r->>'d','') !~ '^([A-Z]{3})?$'
          or (r - array['e','t','o','d','stage','folder','events','warnings']) <> '{}'::jsonb
    ) or exists (
        select 1 from jsonb_array_elements(p_rows) r, jsonb_array_elements(r->'events') ev
        where coalesce(ev->>'k','') not in ('S','L','PICK','DELIVERY','FOH','RCS','DEP','RCF','ARR','DLV')
           or coalesce(ev->>'d','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (ev->>'d')::date is null
           or coalesce(ev->>'t','') !~ '^(([01][0-9]|2[0-3]):[0-5][0-9])?$'
           or coalesce(ev->>'source','') not in ('fsu','order','folder')
           or coalesce(ev->>'airport','') !~ '^([A-Z]{3})?$'
           or (ev - array['k','d','t','airport','source']) <> '{}'::jsonb
    ) then raise exception 'Datos de carpeta no válidos'; end if;
    -- Una carpeta que se está moviendo puede faltar unos segundos. Confirmar las bajas.
    select coalesce(jsonb_agg(r->>'e' order by r->>'e'),'[]') into fingerprint
    from jsonb_array_elements(p_rows) r;
    if prev.candidate is distinct from fingerprint and exists (
        select r->>'e' from jsonb_array_elements(prev.items) r
        except select r->>'e' from jsonb_array_elements(p_rows) r
    ) then
        update gsm_private.feed set candidate=fingerprint, attempt=p_seen where id;
        return 'confirm';
    end if;
    if prev.items is distinct from p_rows then
        with current_locations as (
            select r->>'e' ref, jsonb_agg(distinct r->>'folder' order by r->>'folder') loc
            from jsonb_array_elements(p_rows) r group by 1
        ), prior_locations as (
            select r->>'e' ref, jsonb_agg(distinct r->>'folder' order by r->>'folder') loc
            from jsonb_array_elements(prev.items) r group by 1
        )
        insert into gsm_private.moves(ref,observed,locations)
        select ref,p_seen,coalesce(c.loc,'[]') from current_locations c full join prior_locations p using(ref)
        where c.loc is distinct from p.loc;
    end if;
    update gsm_private.feed set seen=p_seen, attempt=p_seen, source=p_mode,
        items=p_rows, candidate=null where id;
    return 'ok';
end $$;
revoke all on function public.gsm_receive(text,jsonb,timestamptz,text) from public, authenticated, anon;
grant execute on function public.gsm_receive(text,jsonb,timestamptz,text) to anon;

create or replace function public.gsm_folders(p_after timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
    last_read gsm_private.feed%rowtype;
    movements jsonb;
begin
    if not coalesce(public.is_member(),false) then raise exception 'Sin acceso'; end if;
    select * into last_read from gsm_private.feed where id;
    if last_read.seen is null or last_read.seen = p_after then return null; end if;
    select coalesce(jsonb_agg(jsonb_build_object('e',ref,'at',observed,'folders',locations)
        order by observed desc),'[]') into movements
    from (select *,row_number() over(partition by ref order by observed desc) as n
          from gsm_private.moves where ref in (select r->>'e' from jsonb_array_elements(last_read.items) r)) m
    where n <= 12;
    return jsonb_build_object('seen', last_read.seen, 'mode',last_read.source,
                              'rows',last_read.items,'moves',movements);
end $$;
revoke all on function public.gsm_folders(timestamptz) from public, anon, authenticated;
grant execute on function public.gsm_folders(timestamptz) to authenticated;
