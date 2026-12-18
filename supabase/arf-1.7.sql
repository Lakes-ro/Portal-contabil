-- =====================================================================
-- ARF Gestão Contábil · supabase/arf-1.7.sql  (app 1.7.2)
-- Ajustado ao banco real (projeto wssgkqonuxgupxuyxtyv) em 2026-12-18, que já tinha:
-- roles, app_settings, profiles.extra_perms, has_perm(), profiles_guard v4, roles_guard,
-- extra_perms_check(), nf_guard. Faltava o equivalente ao antigo hardening-arf-5.
-- Idempotente: pode rodar de novo no SQL Editor. Não apaga dados.
--
--  1. papéis novos (desenvolvedor, compras, tesoureiro assistente) + canCheckNotes
--  2. roles_guard aceita as permissões novas; desenvolvedor = administrador
--  3. is_admin() e has_role_arf() tratam desenvolvedor como administrador
--  4. sectors (setores) + profiles.sector_id
--  5. notes_fiscal: setor, solicitante e conferência ("Lançada") + RPCs
--  6. nf_select também para quem confere, aprova ou pediu a nota
-- =====================================================================

-- ─────────────── 1. PAPÉIS NOVOS ───────────────
insert into public.roles (key, label, description, is_system, permissions) values
 ('desenvolvedor','Desenvolvedor','Acesso total e personalização do sistema. Equivalente ao Administrador.',true,
   '{"canCreateNote":true,"canApprove":true,"canViewAllNotes":true,"canManageBanks":true,"canManageStores":true,"canViewReports":true,"canSendPend":true,"canManageAssets":true,"canUseCnpj":true,"canDelete":true,"canCheckNotes":true,"canManageSectors":true,"canCrudUsers":true,"canManageUsers":true}'),
 ('compras','Compras','Lança notas informando setor e solicitante.',false,'{"canCreateNote":true,"canSendPend":true}'),
 ('tesoureiro_assistente','Tesoureiro Assistente','Acompanha as notas e o andamento da conferência.',false,
   '{"canViewAllNotes":true,"canViewReports":true,"canSendPend":true}')
on conflict (key) do nothing;

-- tesoureiro e contador conferem notas; admin recebe as permissões novas
update public.roles set permissions = permissions || '{"canCheckNotes":true}'::jsonb
 where key in ('tesoureiro','contador') and not (permissions ? 'canCheckNotes');
update public.roles set permissions = permissions || '{"canCheckNotes":true,"canManageSectors":true,"canCrudUsers":true}'::jsonb
 where key = 'admin' and not (permissions ? 'canCrudUsers');

-- ─────────────── 2. GUARDA DE PAPÉIS ───────────────
create or replace function public.roles_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare k text; v jsonb;
  priv  text[] := array['admin','desenvolvedor'];
  known text[] := array['canCreateNote','canApprove','canViewAllNotes','canManageBanks','canViewReports','canManageUsers',
                        'canSendPend','canManageAssets','canUseCnpj','canManageStores','canDelete',
                        'canCheckNotes','canManageSectors','canCrudUsers'];
begin
  if tg_op = 'DELETE' then
    if auth.uid() is not null and old.is_system then raise exception 'Papéis do sistema não podem ser excluídos.' using errcode = '42501'; end if;
    if exists (select 1 from public.profiles where role = old.key) then
      raise exception 'Papel em uso por usuários. Mude o papel deles antes de excluir.' using errcode = '42501'; end if;
    return old;
  end if;
  new.updated_at := now();
  new.label := btrim(new.label);
  if auth.uid() is null then return new; end if;                 -- manutenção (SQL Editor / service_role)
  if tg_op = 'INSERT' then new.is_system := false; end if;
  if tg_op = 'UPDATE' then
    if new.key is distinct from old.key then raise exception 'A chave do papel é imutável.' using errcode = '42501'; end if;
    if new.is_system is distinct from old.is_system then raise exception 'is_system é imutável.' using errcode = '42501'; end if;
    if old.key = any(priv) and new.permissions is distinct from old.permissions then
      raise exception 'As permissões do Administrador/Desenvolvedor não podem ser alteradas.' using errcode = '42501'; end if;
  end if;
  for k, v in select * from jsonb_each(new.permissions) loop
    if not (k = any(known)) then raise exception 'Permissão desconhecida: %', k using errcode = '22023'; end if;
    if jsonb_typeof(v) <> 'boolean' then raise exception 'Permissão % deve ser true/false.', k using errcode = '22023'; end if;
  end loop;
  if not (new.key = any(priv)) and coalesce((new.permissions->>'canManageUsers')::boolean, false) then
    raise exception 'Somente Administrador/Desenvolvedor gerenciam papéis e personalização.' using errcode = '42501'; end if;
  return new;
end $$;

-- ─────────────── 3. DESENVOLVEDOR = ADMINISTRADOR ───────────────
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.current_role_arf() in ('admin','desenvolvedor'), false)
$$;

create or replace function public.has_role_arf(roles text[]) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.current_role_arf() = any(roles)
                  or (public.current_role_arf() = 'desenvolvedor' and 'admin' = any(roles)), false)
$$;

-- ─────────────── 4. SETORES ───────────────
create table if not exists public.sectors (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 2 and 60),
  code        text check (code is null or char_length(code) <= 20),
  description text check (description is null or char_length(description) <= 200),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists sectors_name_uq on public.sectors (lower(btrim(name)));
alter table public.sectors enable row level security;

drop policy if exists sectors_select on public.sectors;
create policy sectors_select on public.sectors for select to authenticated using (public.is_active_user());
drop policy if exists sectors_insert on public.sectors;
create policy sectors_insert on public.sectors for insert to authenticated with check (public.has_perm('canManageSectors'));
drop policy if exists sectors_update on public.sectors;
create policy sectors_update on public.sectors for update to authenticated using (public.has_perm('canManageSectors')) with check (public.has_perm('canManageSectors'));
drop policy if exists sectors_delete on public.sectors;
create policy sectors_delete on public.sectors for delete to authenticated using (public.has_perm('canManageSectors'));
grant select, insert, update, delete on public.sectors to authenticated;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'sectors_touch_trg') then
    create trigger sectors_touch_trg before update on public.sectors for each row execute function public.fn_update_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'audit_trg' and tgrelid = 'public.sectors'::regclass) then
    create trigger audit_trg after insert or update or delete on public.sectors for each row execute function public.audit_trg();
  end if;
end $$;

-- profiles.sector_id (o profiles_guard já referencia essa coluna)
alter table public.profiles add column if not exists sector_id uuid references public.sectors(id) on delete set null;

-- ─────────────── 5. NOTAS: ORIGEM E CONFERÊNCIA ───────────────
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
  if not exists (select 1 from pg_constraint where conname = 'notes_fiscal_requester_name_ck') then
    alter table public.notes_fiscal add constraint notes_fiscal_requester_name_ck
      check (requester_name is null or char_length(requester_name) <= 120);
  end if;
end $$;
create index if not exists notes_fiscal_launch_idx on public.notes_fiscal (launch_status);
create index if not exists notes_fiscal_sector_idx on public.notes_fiscal (sector_id);

-- conferência só muda pelas RPCs; nota nova sempre nasce "A lançar"
create or replace function public.nf_launch_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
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
language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  if not public.has_perm('canCheckNotes') then raise exception 'Sem permissão para conferir notas.' using errcode = '42501'; end if;
  if p_status not in ('a_lancar','em_analise','lancada','devolvida') then raise exception 'Status inválido.' using errcode = '22023'; end if;
  if p_status = 'devolvida' and char_length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'Informe o motivo da devolução.' using errcode = '22023'; end if;
  perform set_config('arf.launch_rpc', 'on', true);
  update public.notes_fiscal set
    launch_status = p_status,
    checked_by  = case when p_status = 'a_lancar' then null else auth.uid() end,
    checked_at  = case when p_status = 'a_lancar' then null else now() end,
    launch_note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
  where id::text = p_id and status <> 'cancelada';
  get diagnostics n = row_count;
  perform set_config('arf.launch_rpc', 'off', true);
  if n = 0 then raise exception 'Nota não encontrada ou cancelada.'; end if;
end $$;

create or replace function public.update_note_origin(p_id text, p_sector uuid, p_requester uuid, p_requester_name text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  select * into r from public.notes_fiscal where id::text = p_id;
  if not found then raise exception 'Nota não encontrada.'; end if;
  if not (public.has_perm('canApprove') or public.has_perm('canCheckNotes')
          or (r.created_by = auth.uid() and r.status = 'pendente' and r.launch_status in ('a_lancar','devolvida'))) then
    raise exception 'Sem permissão para alterar a origem desta nota.' using errcode = '42501';
  end if;
  update public.notes_fiscal set sector_id = p_sector, requester_id = p_requester,
    requester_name = nullif(left(btrim(coalesce(p_requester_name, '')), 120), '')
  where id::text = p_id;
end $$;

revoke all on function public.mark_note_launched(text, text, text) from public, anon;
revoke all on function public.update_note_origin(text, uuid, uuid, text) from public, anon;
grant execute on function public.mark_note_launched(text, text, text) to authenticated;
grant execute on function public.update_note_origin(text, uuid, uuid, text) to authenticated;

-- ─────────────── 6. QUEM VÊ AS NOTAS ───────────────
drop policy if exists nf_select on public.notes_fiscal;
create policy nf_select on public.notes_fiscal for select to authenticated using (
  public.has_perm('canViewAllNotes') or public.has_perm('canCheckNotes') or public.has_perm('canApprove')
  or ((created_by = (select auth.uid()) or requester_id = (select auth.uid())) and public.is_active_user()));

-- ─────────────── CONFERÊNCIA ───────────────
select 'ok' as arf_17,
  (select count(*) from public.roles) as papeis,
  (select count(*) from public.sectors) as setores,
  (select count(*) from public.profiles where role in ('admin','desenvolvedor') and is_active) as admins_ativos;
