-- ================================================================
-- ARF 1.10.1 · Pendência por loja e separação entre lojas
--   1. Papéis Gerente de Loja, Controller e Gerente da Contabilidade; lojas de cada usuário
--   2. Quem é de uma loja não vê nada das outras (notas, fotos, contas, imobilizado, usuários, pendências)
--   3. Contabilidade manda pendência para a loja; o gerente da loja manda para a contabilidade
--   4. Quem abriu (ou administrador) edita; quem recebe comenta e marca como resolvida
-- Requer arf-1.10-pendencias.sql. Pode rodar mais de uma vez. Não apaga dados.
-- "Usuário de loja" = papel gerente OU qualquer usuário ligado a uma loja em profile_stores,
-- exceto administrador, desenvolvedor e contabilidade. Quem não tem loja marcada continua como antes.
-- ================================================================
begin;

-- ─────────────── 1. Papéis e lojas do usuário ───────────────
insert into public.roles (key, label, description, is_system, permissions) values
 ('gerente', 'Gerente de Loja', 'Vê só a sua loja. Abre pendência para a contabilidade e resolve as que recebe.', true, '{"canSendPend":true}'::jsonb)
on conflict (key) do nothing;
insert into public.roles (key, label, description, is_system, permissions)
select v.key, v.label, v.descr, true, c.permissions
  from (values ('controller', 'Controller', 'Contabilidade: mesmas permissões do contador.'),
               ('gerente_contabilidade', 'Gerente da Contabilidade', 'Contabilidade: mesmas permissões do contador.')) v(key, label, descr),
       public.roles c where c.key = 'contador'
on conflict (key) do nothing;

create table if not exists public.profile_stores (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  store_id   uuid not null references public.projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (profile_id, store_id));
alter table public.profile_stores enable row level security;
drop policy if exists pstores_select on public.profile_stores;
drop policy if exists pstores_insert on public.profile_stores;
drop policy if exists pstores_delete on public.profile_stores;

-- Contabilidade: enxerga todas as lojas
create or replace function public.is_accounting() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active
                 and role in ('contador', 'controller', 'gerente_contabilidade'))
$$;
-- Usuário limitado às suas lojas
create or replace function public.store_scoped() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid()
                 and p.role not in ('admin', 'desenvolvedor', 'contador', 'controller', 'gerente_contabilidade')
                 and (p.role = 'gerente' or exists (select 1 from public.profile_stores s where s.profile_id = p.id)))
$$;
-- Pode tocar em algo desta loja? (sem loja informada: só quem não é limitado)
create or replace function public.store_ok(p_store uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not public.store_scoped()
      or exists (select 1 from public.profile_stores where profile_id = auth.uid() and store_id = p_store)
$$;
create or replace function public.manages_store(p_store uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profile_stores s join public.profiles p on p.id = s.profile_id
                 where s.profile_id = auth.uid() and s.store_id = p_store and p.role = 'gerente' and p.is_active)
$$;
-- Usuário de loja vê: ele mesmo, colegas da mesma loja e administração/contabilidade
create or replace function public.profile_visible(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_id = auth.uid() or not public.store_scoped()
      or exists (select 1 from public.profiles where id = p_id and role in ('admin', 'desenvolvedor', 'contador', 'controller', 'gerente_contabilidade'))
      or exists (select 1 from public.profile_stores a join public.profile_stores b on b.store_id = a.store_id
                 where a.profile_id = auth.uid() and b.profile_id = p_id)
$$;

create policy pstores_select on public.profile_stores for select to authenticated using (public.is_active_user() and public.store_ok(store_id));
-- Só quem gerencia usuários liga alguém a uma loja, e nunca a si mesmo (exceto administrador).
create policy pstores_insert on public.profile_stores for insert to authenticated with check (
  public.is_admin() or (public.has_perm('canCrudUsers') and profile_id <> (select auth.uid()) and public.store_ok(store_id)));
create policy pstores_delete on public.profile_stores for delete to authenticated using (
  public.is_admin() or (public.has_perm('canCrudUsers') and profile_id <> (select auth.uid()) and public.store_ok(store_id)));
revoke all on public.profile_stores from anon;
grant select, insert, delete on public.profile_stores to authenticated;

-- ─────────────── 2. Uma loja não vê a outra ───────────────
-- Políticas RESTRICTIVE: somam-se às atuais e só tiram acesso, nunca dão.
drop policy if exists loja_projects on public.projects;
create policy loja_projects on public.projects as restrictive for all to authenticated using (public.store_ok(id)) with check (public.store_ok(id));
drop policy if exists loja_notes on public.notes_fiscal;
create policy loja_notes on public.notes_fiscal as restrictive for all to authenticated using (public.store_ok(project_id)) with check (public.store_ok(project_id));
drop policy if exists loja_banks on public.bank_accounts;
create policy loja_banks on public.bank_accounts as restrictive for all to authenticated using (public.store_ok(project_id)) with check (public.store_ok(project_id));
drop policy if exists loja_assets on public.fixed_assets;
create policy loja_assets on public.fixed_assets as restrictive for all to authenticated using (public.store_ok(store_id)) with check (public.store_ok(store_id));
drop policy if exists loja_layouts on public.store_layouts;
create policy loja_layouts on public.store_layouts as restrictive for all to authenticated using (public.store_ok(store_id)) with check (public.store_ok(store_id));
drop policy if exists loja_media on public.asset_media;
create policy loja_media on public.asset_media as restrictive for all to authenticated using (public.store_ok(store_id)) with check (public.store_ok(store_id));
drop policy if exists loja_cnpj on public.cnpj_registry;
create policy loja_cnpj on public.cnpj_registry as restrictive for all to authenticated
  using (not public.store_scoped() or created_by = (select auth.uid())) with check (not public.store_scoped() or created_by = (select auth.uid()));
drop policy if exists loja_profiles on public.profiles;
create policy loja_profiles on public.profiles as restrictive for select to authenticated using (public.profile_visible(id));
-- Esta política liberava nome e e-mail de todos até para conta desativada; profiles_select já cobre os ativos.
drop policy if exists arf_profiles_sel on public.profiles;

-- Tabelas sem coluna de loja: fechadas para usuário de loja
do $$ declare t text; begin
  foreach t in array array['conciliation_log','funcionarios','pendencias_contabeis','anotacoes_mes','map_departamentos','map_verbas'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists loja_bloqueio on public.%I', t);
      execute format('create policy loja_bloqueio on public.%I as restrictive for all to authenticated using (not public.store_scoped()) with check (not public.store_scoped())', t);
    end if;
  end loop;
end $$;

-- As funções de nota (conferência, origem, foto, reenvio) passam por cima do RLS: este trigger as limita.
create or replace function public.nf_store_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (public.store_ok(old.project_id) and public.store_ok(new.project_id)) then
    raise exception 'Nota de outra loja.' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists nf_store_guard_trg on public.notes_fiscal;
create trigger nf_store_guard_trg before update on public.notes_fiscal for each row execute function public.nf_store_guard();

-- Arquivos: foto de nota (pasta do autor, ou nota visível) e imobilizado (pasta = loja)
drop policy if exists loja_obj on storage.objects;
create policy loja_obj on storage.objects as restrictive for all to authenticated using (
  bucket_id not in ('notas', 'imobilizado') or not public.store_scoped()
  or (bucket_id = 'notas' and ((storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.notes_fiscal n where n.fiscal_note_url = objects.name)))
  or (bucket_id = 'imobilizado' and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1]))
) with check (
  bucket_id not in ('notas', 'imobilizado') or not public.store_scoped()
  or (bucket_id = 'notas' and (storage.foldername(name))[1] = (select auth.uid())::text)
  or (bucket_id = 'imobilizado' and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1])));

-- ─────────────── 3. Destino e visibilidade da pendência ───────────────
alter table public.internal_pendencies alter column recipient_id drop not null;
alter table public.internal_pendencies add column if not exists target text not null default 'loja';
alter table public.internal_pendencies drop constraint if exists pend_target_chk;
alter table public.internal_pendencies add  constraint pend_target_chk check (
  target in ('loja', 'contabilidade', 'pessoal')
  and (target <> 'loja' or project_id is not null or recipient_id is not null)
  and (target <> 'pessoal' or project_id is null));

create or replace function public.pend_visible(p_sender uuid, p_recipient uuid, p_store uuid, p_target text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_active_user() and case
    when public.is_admin() then true
    when public.store_scoped() then public.manages_store(p_store) or (p_sender = auth.uid() and public.store_ok(p_store))
    when public.is_accounting() then p_target <> 'pessoal' or p_sender = auth.uid()
    else p_sender = auth.uid() or coalesce(p_recipient = auth.uid(), false) end
$$;

drop policy if exists pend_select on public.internal_pendencies;
create policy pend_select on public.internal_pendencies for select to authenticated using (public.pend_visible(sender_id, recipient_id, project_id, target));
drop policy if exists pend_update on public.internal_pendencies;
create policy pend_update on public.internal_pendencies for update to authenticated
  using (public.pend_visible(sender_id, recipient_id, project_id, target)) with check (public.pend_visible(sender_id, recipient_id, project_id, target));
drop policy if exists pend_insert on public.internal_pendencies;
create policy pend_insert on public.internal_pendencies for insert to authenticated with check (
  sender_id = (select auth.uid()) and public.has_perm('canSendPend')
  and (not public.store_scoped() or (target = 'contabilidade' and public.store_ok(project_id))));

-- Mensagens (e imagens, pelo bucket) seguem a pendência: a subconsulta respeita o RLS dela.
drop policy if exists msg_select on public.pendency_messages;
create policy msg_select on public.pendency_messages for select to authenticated using (
  exists (select 1 from public.internal_pendencies p where p.id = pendency_messages.pendency_id));
drop policy if exists msg_insert on public.pendency_messages;
create policy msg_insert on public.pendency_messages for insert to authenticated with check (
  sender_id = (select auth.uid()) and public.is_active_user()
  and exists (select 1 from public.internal_pendencies p where p.id = pendency_messages.pendency_id));

-- ─────────────── 4. Quem edita (trigger pend_guard_trg já existe) ───────────────
create or replace function public.pend_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  -- auth.uid() nulo = SQL Editor / service_role
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.sender_id is distinct from old.sender_id or new.note_fiscal_id is distinct from old.note_fiscal_id
     or new.import_ref is distinct from old.import_ref or new.created_at is distinct from old.created_at then
    raise exception 'Remetente e origem da pendência não podem ser alterados.' using errcode = '42501';
  end if;
  if old.sender_id is distinct from auth.uid() then
    -- quem recebe: só marca como resolvida ou reabre
    if (to_jsonb(new) - 'status' - 'closed_period' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'closed_period' - 'updated_at') then
      raise exception 'Só quem abriu a pendência pode editar os dados.' using errcode = '42501'; end if;
    if new.status is distinct from old.status and new.status not in ('aberta', 'resolvida') then
      raise exception 'Você pode comentar, marcar como resolvida ou reabrir.' using errcode = '42501'; end if;
  elsif public.store_scoped() and (new.target, new.project_id) is distinct from (old.target, old.project_id)
        and not (new.target = 'contabilidade' and public.store_ok(new.project_id)) then
    raise exception 'A loja só pode enviar pendência para a contabilidade.' using errcode = '42501';
  end if;
  return new;
end $$;

do $$ declare f text; begin
  foreach f in array array['is_accounting()','store_scoped()','store_ok(uuid)','manages_store(uuid)','profile_visible(uuid)','pend_visible(uuid,uuid,uuid,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
revoke all on function public.nf_store_guard() from public, anon, authenticated;

commit;
notify pgrst, 'reload schema';

-- ─────────────── CONFERÊNCIA ───────────────
select 'ok' as arf_1101,
  (select count(*) from public.roles where key in ('gerente','controller','gerente_contabilidade')) as papeis_3,
  (select count(*) from pg_policies where policyname like 'loja\_%') as politicas_de_loja,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'internal_pendencies' and column_name = 'target') as destino_1;
