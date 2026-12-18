-- =====================================================================
-- ARF Gestão Contábil · supabase/arf-1.7.sql  (app 1.7.2)
-- Rode no Supabase → SQL Editor (projeto wssgkqonuxgupxuyxtyv). Pode rodar de novo: é idempotente.
-- Substitui os antigos hardening-arf-3 … -6 (papéis, personalização, setores, conferência,
-- permissões extras). Não apaga dados.
--
--  1. roles ............ papéis e permissões editáveis (tela Papéis e Permissões)
--  2. app_settings ..... personalização (nome, logo, cor, menus)
--  3. sectors .......... setores (Compras, Financeiro…)
--  4. profiles ......... sector_id, extra_perms, papéis dinâmicos, guarda contra auto-promoção
--  5. notes_fiscal ..... setor, solicitante e conferência ("Lançada") + RPCs
--  6. políticas extras . para os papéis novos (compras, tesoureiro assistente…) enxergarem o necessário
-- =====================================================================

-- ─────────────────────────── 1. PAPÉIS ───────────────────────────────
create table if not exists public.roles (
  key         text primary key,
  label       text not null,
  description text,
  is_system   boolean not null default false,
  permissions jsonb   not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.roles add column if not exists label       text;
alter table public.roles add column if not exists description text;
alter table public.roles add column if not exists is_system   boolean not null default false;
alter table public.roles add column if not exists permissions jsonb   not null default '{}'::jsonb;
alter table public.roles add column if not exists created_at  timestamptz not null default now();
alter table public.roles add column if not exists updated_at  timestamptz not null default now();
create unique index if not exists roles_key_uq on public.roles (key);

insert into public.roles (key, label, description, is_system, permissions) values
 ('admin','Administrador','Acesso total. Gerencia usuários, papéis e personalização.',true,'{}'),
 ('desenvolvedor','Desenvolvedor','Acesso total e personalização do sistema. Equivalente ao Administrador.',true,'{}'),
 ('tesoureiro','Tesoureiro','Aprova notas, gera Pix e cuida das contas.',true,
   '{"canApprove":true,"canCreateNote":true,"canViewAllNotes":true,"canViewReports":true,"canManageBanks":true,"canManageStores":true,"canSendPend":true,"canManageAssets":true,"canCheckNotes":true}'),
 ('contador','Contador','Lança e confere notas, relatórios e imobilizado.',true,
   '{"canCreateNote":true,"canViewAllNotes":true,"canViewReports":true,"canManageStores":true,"canSendPend":true,"canManageAssets":true,"canUseCnpj":true,"canCheckNotes":true}'),
 ('dp','Depto. Pessoal','Relatórios e pendências.',true,'{"canViewReports":true,"canSendPend":true}'),
 ('caixa','Caixa','Lança notas.',true,'{"canCreateNote":true}'),
 ('compras','Compras','Lança notas informando setor e solicitante.',false,'{"canCreateNote":true,"canSendPend":true}'),
 ('tesoureiro_assistente','Tesoureiro Assistente','Acompanha as notas e o andamento da conferência.',false,
   '{"canViewAllNotes":true,"canViewReports":true,"canSendPend":true}')
on conflict (key) do nothing;

-- ───────────────────── 2. PERSONALIZAÇÃO ─────────────────────────────
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- ─────────────────────────── 3. SETORES ──────────────────────────────
create table if not exists public.sectors (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) between 2 and 60),
  code        text,
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists sectors_name_uq on public.sectors (lower(trim(name)));

-- ─────────────────────── 4. PERFIS (profiles) ────────────────────────
alter table public.profiles add column if not exists email       text;
alter table public.profiles add column if not exists sector_id   uuid references public.sectors(id) on delete set null;
alter table public.profiles add column if not exists extra_perms jsonb not null default '{}'::jsonb;

-- Papéis passam a vir da tabela roles: remove CHECKs fixos em profiles.role (ex.: role in ('admin',…))
do $$
declare c record; t text;
begin
  for c in select con.conname from pg_constraint con
           where con.conrelid = 'public.profiles'::regclass and con.contype = 'c'
             and pg_get_constraintdef(con.oid) ilike '%role%'
             and pg_get_constraintdef(con.oid) not ilike '%extra_perms%' loop
    execute format('alter table public.profiles drop constraint %I', c.conname);
    raise notice 'Removido CHECK fixo de papéis: %', c.conname;
  end loop;
  -- se role for ENUM, tenta virar text; se políticas impedirem, acrescenta os valores novos ao enum
  select data_type into t from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='role';
  if t = 'USER-DEFINED' then
    begin
      alter table public.profiles alter column role type text using role::text;
    exception when others then
      declare en text;
      begin
        select udt_name into en from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='role';
        execute format('alter type public.%I add value if not exists %L', en, 'desenvolvedor');
        execute format('alter type public.%I add value if not exists %L', en, 'compras');
        execute format('alter type public.%I add value if not exists %L', en, 'tesoureiro_assistente');
        raise notice 'profiles.role é ENUM (%): adicionados os papéis novos. Papéis personalizados exigem converter a coluna para text.', en;
      end;
    end;
  end if;
end $$;

-- ───────────────────── FUNÇÕES DE PERMISSÃO ──────────────────────────
-- (SECURITY DEFINER: leem profiles/roles sem cair na própria RLS)
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role::text from public.profiles p where p.id = auth.uid() and coalesce(p.is_active, true)
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and coalesce(p.is_active, true))
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin','desenvolvedor'), false)
$$;

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.profiles pr
    left join public.roles r on r.key = pr.role::text
    where pr.id = auth.uid() and coalesce(pr.is_active, true)
      and p <> 'canManageUsers'
      and (coalesce(r.permissions ->> p, 'false') = 'true' or coalesce(pr.extra_perms ->> p, 'false') = 'true')
  )
$$;

create or replace function public.can_crud_users() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_perm('canCrudUsers')
$$;

-- extra_perms: só chaves conhecidas, valores booleanos, nunca canManageUsers
create or replace function public.extra_perms_check(e jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(e) = 'object' and not exists (
    select 1 from jsonb_each(e) kv
    where kv.key not in ('canCreateNote','canApprove','canViewAllNotes','canManageBanks','canManageStores','canViewReports',
                         'canSendPend','canManageAssets','canUseCnpj','canDelete','canCheckNotes','canManageSectors','canCrudUsers')
       or jsonb_typeof(kv.value) <> 'boolean')
$$;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_extra_perms_ck') then
    alter table public.profiles add constraint profiles_extra_perms_ck check (public.extra_perms_check(extra_perms));
  end if;
end $$;

grant execute on function public.my_role(), public.is_active_user(), public.is_admin(), public.has_perm(text), public.can_crud_users() to authenticated;

-- ───────────────────── GUARDAS (triggers) ────────────────────────────
-- Observação: auth.uid() é NULL no SQL Editor e na Edge Function (service_role) → guardas liberam.

-- roles: só admin/dev alteram; canManageUsers nunca vai para outro papel; papéis do sistema e em uso não são excluídos
create or replace function public.roles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'Somente Administrador ou Desenvolvedor altera papéis.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    if old.is_system then raise exception 'Papel do sistema não pode ser excluído.'; end if;
    if exists (select 1 from public.profiles where role::text = old.key) then
      raise exception 'Papel em uso por usuários. Mude o papel deles antes.';
    end if;
    return old;
  end if;
  if new.key !~ '^[a-z][a-z0-9_]{1,39}$' or new.key = 'demo' then raise exception 'Código de papel inválido.'; end if;
  if jsonb_typeof(coalesce(new.permissions, '{}'::jsonb)) <> 'object' then raise exception 'Permissões inválidas.'; end if;
  if new.key in ('admin','desenvolvedor') then
    new.permissions := '{}'::jsonb;              -- têm tudo por definição (is_admin)
  else
    new.permissions := coalesce(new.permissions, '{}'::jsonb) - 'canManageUsers';
  end if;
  if tg_op = 'UPDATE' then
    if new.key <> old.key then raise exception 'O código do papel não pode mudar.'; end if;
    if auth.uid() is not null then new.is_system := old.is_system; end if;
  elsif auth.uid() is not null then
    new.is_system := false;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists roles_guard_trg on public.roles;
create trigger roles_guard_trg before insert or update or delete on public.roles
  for each row execute function public.roles_guard();

-- profiles: papel precisa existir; ninguém (fora admin/dev) muda papel, ativo, setor, e-mail ou extras pelo cliente
create or replace function public.profiles_arf_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is not null and not exists (select 1 from public.roles where key = new.role::text) then
    raise exception 'Papel inexistente: %', new.role;
  end if;
  if auth.uid() is null or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.extra_perms := '{}'::jsonb;
    return new;
  end if;
  if new.role::text is distinct from old.role::text
     or new.is_active   is distinct from old.is_active
     or new.extra_perms is distinct from old.extra_perms
     or new.sector_id   is distinct from old.sector_id
     or new.email       is distinct from old.email then
    raise exception 'Sem permissão para alterar papel, status, setor, e-mail ou permissões.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists profiles_arf_guard_trg on public.profiles;
create trigger profiles_arf_guard_trg before insert or update on public.profiles
  for each row execute function public.profiles_arf_guard();

-- app_settings: carimbo de quem alterou
create or replace function public.app_settings_stamp() returns trigger
language plpgsql as $$ begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists app_settings_stamp_trg on public.app_settings;
create trigger app_settings_stamp_trg before insert or update on public.app_settings
  for each row execute function public.app_settings_stamp();

-- ───────────────────── 5. NOTAS: ORIGEM E CONFERÊNCIA ────────────────
alter table public.notes_fiscal add column if not exists sector_id      uuid references public.sectors(id) on delete set null;
alter table public.notes_fiscal add column if not exists requester_id   uuid references public.profiles(id) on delete set null;
alter table public.notes_fiscal add column if not exists requester_name text;
alter table public.notes_fiscal add column if not exists launch_status  text not null default 'a_lancar';
alter table public.notes_fiscal add column if not exists checked_by     uuid references public.profiles(id) on delete set null;
alter table public.notes_fiscal add column if not exists checked_at     timestamptz;
alter table public.notes_fiscal add column if not exists launch_note    text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'notes_fiscal_launch_status_ck') then
    alter table public.notes_fiscal add constraint notes_fiscal_launch_status_ck
      check (launch_status in ('a_lancar','em_analise','lancada','devolvida'));
  end if;
end $$;
create index if not exists notes_fiscal_launch_idx on public.notes_fiscal (launch_status);

-- Conferência só muda pelas RPCs abaixo; nota nova sempre nasce "A lançar"
create or replace function public.nf_launch_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce(current_setting('arf.launch_rpc', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.launch_status := 'a_lancar'; new.checked_by := null; new.checked_at := null; new.launch_note := null;
  elsif new.launch_status is distinct from old.launch_status or new.checked_by is distinct from old.checked_by
     or new.checked_at is distinct from old.checked_at or new.launch_note is distinct from old.launch_note then
    raise exception 'A conferência só pode ser alterada pela tela Conferência.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists nf_launch_guard_trg on public.notes_fiscal;
create trigger nf_launch_guard_trg before insert or update on public.notes_fiscal
  for each row execute function public.nf_launch_guard();

create or replace function public.mark_note_launched(p_id text, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.has_perm('canCheckNotes') then raise exception 'Sem permissão para conferir notas.' using errcode = '42501'; end if;
  if p_status not in ('a_lancar','em_analise','lancada','devolvida') then raise exception 'Status inválido.'; end if;
  if p_status = 'devolvida' and char_length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Informe o motivo da devolução.'; end if;
  perform set_config('arf.launch_rpc', 'on', true);
  update public.notes_fiscal set
    launch_status = p_status,
    checked_by  = case when p_status = 'a_lancar' then null else auth.uid() end,
    checked_at  = case when p_status = 'a_lancar' then null else now() end,
    launch_note = nullif(left(trim(coalesce(p_note, '')), 500), '')
  where id::text = p_id;
  get diagnostics n = row_count;
  perform set_config('arf.launch_rpc', 'off', true);
  if n = 0 then raise exception 'Nota não encontrada.'; end if;
end $$;

create or replace function public.update_note_origin(p_id text, p_sector uuid, p_requester uuid, p_requester_name text) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.notes_fiscal where id::text = p_id;
  if not found then raise exception 'Nota não encontrada.'; end if;
  if not (public.has_perm('canApprove') or public.has_perm('canCheckNotes')
          or (r.created_by::text = auth.uid()::text and r.status::text = 'pendente' and r.launch_status in ('a_lancar','devolvida'))) then
    raise exception 'Sem permissão para alterar a origem desta nota.' using errcode = '42501';
  end if;
  update public.notes_fiscal set sector_id = p_sector, requester_id = p_requester,
    requester_name = nullif(left(trim(coalesce(p_requester_name, '')), 120), '')
  where id::text = p_id;
end $$;

revoke all on function public.mark_note_launched(text, text, text) from public, anon;
revoke all on function public.update_note_origin(text, uuid, uuid, text) from public, anon;
grant execute on function public.mark_note_launched(text, text, text) to authenticated;
grant execute on function public.update_note_origin(text, uuid, uuid, text) to authenticated;

-- (Opcional) notas antigas entram como "A lançar". Para marcar como lançadas as já pagas/conciliadas, rode à parte:
--   update public.notes_fiscal set launch_status = 'lancada', checked_at = now() where status = 'pago_conciliado';

-- ───────────────────── 6. RLS (políticas) ────────────────────────────
alter table public.roles        enable row level security;
alter table public.app_settings enable row level security;
alter table public.sectors      enable row level security;

drop policy if exists arf_roles_select on public.roles;
create policy arf_roles_select on public.roles for select to authenticated using (true);
drop policy if exists arf_roles_write on public.roles;
create policy arf_roles_write on public.roles for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- personalização é lida antes do login (nome/logo na tela de entrada)
drop policy if exists arf_settings_select on public.app_settings;
create policy arf_settings_select on public.app_settings for select to anon, authenticated using (true);
drop policy if exists arf_settings_write on public.app_settings;
create policy arf_settings_write on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists arf_sectors_select on public.sectors;
create policy arf_sectors_select on public.sectors for select to authenticated using (public.is_active_user());
drop policy if exists arf_sectors_write on public.sectors;
create policy arf_sectors_write on public.sectors for all to authenticated
  using (public.has_perm('canManageSectors')) with check (public.has_perm('canManageSectors'));

-- Políticas ADICIONAIS (somam às já existentes) para que papéis novos/personalizados funcionem:
do $$ begin
  -- notas: quem vê todas, confere, aprova, lançou ou pediu
  drop policy if exists arf_nf_select on public.notes_fiscal;
  create policy arf_nf_select on public.notes_fiscal for select to authenticated using (
    public.has_perm('canViewAllNotes') or public.has_perm('canCheckNotes') or public.has_perm('canApprove')
    or created_by::text = auth.uid()::text or requester_id = auth.uid());
  drop policy if exists arf_nf_insert on public.notes_fiscal;
  create policy arf_nf_insert on public.notes_fiscal for insert to authenticated
    with check (public.has_perm('canCreateNote') and created_by::text = auth.uid()::text);
  -- usuários ativos enxergam a lista de pessoas (solicitante), lojas e contas (para lançar a nota)
  drop policy if exists arf_profiles_select on public.profiles;
  create policy arf_profiles_select on public.profiles for select to authenticated using (public.is_active_user());
  if to_regclass('public.projects') is not null then
    execute 'drop policy if exists arf_projects_select on public.projects';
    execute 'create policy arf_projects_select on public.projects for select to authenticated using (public.is_active_user())';
  end if;
  if to_regclass('public.bank_accounts') is not null then
    execute 'drop policy if exists arf_banks_select on public.bank_accounts';
    execute 'create policy arf_banks_select on public.bank_accounts for select to authenticated using (public.is_active_user())';
  end if;
end $$;

grant select on public.roles, public.sectors to authenticated;
grant insert, update, delete on public.roles, public.sectors, public.app_settings to authenticated;
grant select on public.app_settings to anon, authenticated;

-- ───────────────────── CONFERÊNCIA FINAL ─────────────────────────────
select 'ok' as arf_17,
  (select count(*) from public.roles)   as papeis,
  (select count(*) from public.sectors) as setores,
  (select count(*) from public.profiles where role::text in ('admin','desenvolvedor') and coalesce(is_active, true)) as admins_ativos;
