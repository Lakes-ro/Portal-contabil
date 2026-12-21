-- ================================================================
-- ARF 1.10.0 · Pendências completas
--   1. Valor, conta, subconta, departamento, área, previsão e encerramento
--   2. Imagens e arquivos nas mensagens (bucket privado "pendencias")
--   3. Nomes de contas/departamentos e anotações pessoais do mês
--   4. Excluir pendência (quem abriu ou administrador)
-- Rodar inteiro no Supabase › SQL Editor. Pode rodar mais de uma vez.
-- Não apaga nem altera pendências existentes. Requer arf-1.7.sql.
-- ================================================================
begin;

-- ─────────────── 1. Campos da pendência ───────────────
alter table public.internal_pendencies
  add column if not exists amount        numeric(14,2),
  add column if not exists account_code  text,
  add column if not exists subaccount    text,
  add column if not exists department    text,
  add column if not exists area          text,
  add column if not exists due_period    date,
  add column if not exists closed_period date,
  add column if not exists import_ref    text;
alter table public.internal_pendencies drop constraint if exists pend_amount_chk;
alter table public.internal_pendencies add  constraint pend_amount_chk check (amount is null or amount >= 0);
alter table public.internal_pendencies drop constraint if exists pend_area_chk;
alter table public.internal_pendencies add  constraint pend_area_chk
  check (area is null or area in ('Ativo','Passivo','DRE','Fiscal','Societário'));
alter table public.internal_pendencies drop constraint if exists pend_text_chk;
alter table public.internal_pendencies add  constraint pend_text_chk check (
  char_length(coalesce(account_code,'')) <= 60 and char_length(coalesce(subaccount,'')) <= 60
  and char_length(coalesce(department,'')) <= 80 and char_length(coalesce(import_ref,'')) <= 80);

-- "Eu mesmo (só acompanhar)": remetente = destinatário. Solta só uma eventual regra que proíba isso.
do $$ declare c record; begin
  for c in select conname from pg_constraint
            where conrelid = 'public.internal_pendencies'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ~ 'sender_id' and pg_get_constraintdef(oid) ~ 'recipient_id'
              and pg_get_constraintdef(oid) ~ '<>'
  loop execute format('alter table public.internal_pendencies drop constraint %I', c.conname); end loop;
end $$;

-- ─────────────── 2. Anexos ───────────────
-- Cada item: {"path","name","type","size"}. Mensagem pode ter só imagem (texto vazio).
alter table public.pendency_messages add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table public.pendency_messages drop constraint if exists pmsg_attachments_chk;
alter table public.pendency_messages add  constraint pmsg_attachments_chk
  check (case when jsonb_typeof(attachments) = 'array' then jsonb_array_length(attachments) <= 20 else false end);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pendencias', 'pendencias', false, 20971520, array[
  'image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','application/pdf','text/csv','text/plain',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Caminho: <id da pendência>/<id do usuário>/<arquivo>.
-- A consulta a internal_pendencies respeita o RLS dela: só vê o anexo quem vê a pendência.
drop policy if exists pend_obj_select on storage.objects;
drop policy if exists pend_obj_insert on storage.objects;
drop policy if exists pend_obj_delete on storage.objects;
create policy pend_obj_select on storage.objects for select to authenticated using (
  bucket_id = 'pendencias' and public.is_active_user() and (
    (storage.foldername(name))[2] = (select auth.uid())::text or public.is_admin()
    or exists (select 1 from public.internal_pendencies p where p.id::text = (storage.foldername(objects.name))[1])));
create policy pend_obj_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'pendencias' and public.is_active_user()
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and exists (select 1 from public.internal_pendencies p where p.id::text = (storage.foldername(objects.name))[1]));
create policy pend_obj_delete on storage.objects for delete to authenticated using (
  bucket_id = 'pendencias' and public.is_active_user()
  and ((storage.foldername(name))[2] = (select auth.uid())::text or public.is_admin()));

-- ─────────────── 3. Nomes de contas/departamentos e anotações ───────────────
create table if not exists public.pendency_codes (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('conta','departamento')),
  code text not null check (char_length(btrim(code)) between 1 and 80),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  created_at timestamptz not null default now());
create unique index if not exists pendency_codes_uk on public.pendency_codes (kind, lower(code));
alter table public.pendency_codes enable row level security;
drop policy if exists pcodes_select on public.pendency_codes;
drop policy if exists pcodes_write  on public.pendency_codes;
create policy pcodes_select on public.pendency_codes for select to authenticated using (public.is_active_user());
create policy pcodes_write  on public.pendency_codes for all to authenticated
  using (public.is_active_user() and public.has_perm('canSendPend'))
  with check (public.is_active_user() and public.has_perm('canSendPend'));

create table if not exists public.period_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  period date not null,
  content text not null default '' check (char_length(content) <= 50000),
  created_at timestamptz not null default now(),
  unique (user_id, period));
alter table public.period_notes enable row level security;
drop policy if exists pnotes_own on public.period_notes;
create policy pnotes_own on public.period_notes for all to authenticated
  using (public.is_active_user() and user_id = (select auth.uid()))
  with check (public.is_active_user() and user_id = (select auth.uid()));

revoke all on public.pendency_codes, public.period_notes from anon;
grant select, insert, update, delete on public.pendency_codes, public.period_notes to authenticated;

-- ─────────────── 4. Excluir pendência ───────────────
create or replace function public.delete_pendency(p_id text)
returns void language plpgsql security definer set search_path = public as $$
declare p public.internal_pendencies;
begin
  if not public.is_active_user() then raise exception 'Usuário inativo.' using errcode = '42501'; end if;
  select * into p from public.internal_pendencies where id::text = p_id for update;
  if not found then raise exception 'Pendência não encontrada.'; end if;
  if p.sender_id is distinct from auth.uid() and not public.is_admin() then
    raise exception 'Só quem abriu a pendência ou o administrador pode excluir.' using errcode = '42501'; end if;
  delete from public.pendency_messages where pendency_id = p.id;
  delete from public.internal_pendencies where id = p.id;
end $$;
revoke all on function public.delete_pendency(text) from public, anon;
grant execute on function public.delete_pendency(text) to authenticated;

commit;
notify pgrst, 'reload schema';

-- ─────────────── CONFERÊNCIA ───────────────
select 'ok' as arf_110,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'internal_pendencies'
     and column_name in ('amount','account_code','subaccount','department','area','due_period','closed_period','import_ref')) as colunas_8,
  (select count(*) from storage.buckets where id = 'pendencias') as bucket_1,
  (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'pend_obj_%') as politicas_3;
