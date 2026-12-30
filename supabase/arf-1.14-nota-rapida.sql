-- ================================================================
-- ARF 1.14 · Lançamento curto: foto, setor e data de emissão
--   1. A nota pode nascer sem emitente, CPF/CNPJ, valor e loja
--   2. Sem esses dados ela não pode ser aprovada, paga nem marcada como Lançada
--   3. Quem lançou vê a própria nota enquanto ela não tem loja
--   4. complete_note: quem confere ou aprova preenche os dados
--   5. fix_quick_note: quem lançou corrige foto, setor e data
-- Rodar inteiro no Supabase › SQL Editor, ANTES de publicar a 1.14.0. Pode rodar mais de uma vez.
-- Requer arf-1.7, arf-1.9.1 e arf-1.10.1. Não apaga dados.
-- ================================================================
begin;

-- ─────────────── 1. Campos que podem ficar para depois ───────────────
do $$ declare c text; begin
  for c in select column_name from information_schema.columns
            where table_schema = 'public' and table_name = 'notes_fiscal' and is_nullable = 'NO' and is_generated = 'NEVER'
              and column_name in ('emitter_name', 'emitter_cnpj', 'emitter_type', 'gross_amount', 'net_amount', 'project_id') loop
    execute format('alter table public.notes_fiscal alter column %I drop not null', c);
  end loop;
end $$;

-- ─────────────── 2. Nota incompleta não avança ───────────────
alter table public.notes_fiscal drop constraint if exists notes_fiscal_completa_ck;
alter table public.notes_fiscal add constraint notes_fiscal_completa_ck check (
  (emitter_name is not null and gross_amount is not null and project_id is not null)
  or (status in ('pendente', 'cancelada') and launch_status <> 'lancada')) not valid;

-- ─────────────── 3. Nota ainda sem loja ───────────────
-- Usuário ligado a lojas só alcança notas das suas lojas; a que ele mesmo lançou sem loja também é dele.
create or replace function public.note_store_ok(p_store uuid, p_author uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.store_ok(p_store) or (p_store is null and p_author = auth.uid())
$$;
drop policy if exists loja_notes on public.notes_fiscal;
create policy loja_notes on public.notes_fiscal as restrictive for all to authenticated
  using (public.note_store_ok(project_id, created_by)) with check (public.note_store_ok(project_id, created_by));

create or replace function public.nf_store_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (public.note_store_ok(old.project_id, old.created_by) and public.note_store_ok(new.project_id, new.created_by)) then
    raise exception 'Nota de outra loja.' using errcode = '42501'; end if;
  return new;
end $$;

-- ─────────────── 4. Completar os dados (quem confere ou aprova) ───────────────
create or replace function public.complete_note(p_id text, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  n public.notes_fiscal;
  v numeric := nullif(p->>'gross_amount', '')::numeric;
  dg text := regexp_replace(coalesce(p->>'emitter_cnpj', ''), '\D', '', 'g');
  prj uuid := nullif(p->>'project_id', '')::uuid;
begin
  if not public.is_active_user() then raise exception 'Usuário inativo.' using errcode = '42501'; end if;
  if not (public.has_perm('canCheckNotes') or public.has_perm('canApprove')) then
    raise exception 'Sem permissão para completar notas.' using errcode = '42501'; end if;
  select * into n from public.notes_fiscal where id::text = p_id for update;
  if not found then raise exception 'Nota não encontrada.'; end if;
  if n.status <> 'pendente' or n.launch_status = 'lancada' then
    raise exception 'Esta nota já foi aprovada, paga ou lançada e não pode mais ser alterada.' using errcode = '42501'; end if;
  if v is null or v <= 0 then raise exception 'Informe o valor da nota.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p->>'emitter_name', ''))) < 2 then raise exception 'Informe o emitente.' using errcode = '22023'; end if;
  if char_length(dg) not in (11, 14) then raise exception 'CPF/CNPJ do emitente inválido.' using errcode = '22023'; end if;
  if prj is null or not exists (select 1 from public.projects where id = prj) then
    raise exception 'Loja inválida.' using errcode = '22023'; end if;

  update public.notes_fiscal set
    emitter_name        = left(btrim(p->>'emitter_name'), 160),
    emitter_cnpj        = left(btrim(p->>'emitter_cnpj'), 18),
    emitter_type        = case when char_length(dg) = 11 then 'pessoa_fisica' else 'simples' end,
    fiscal_note_number  = nullif(left(btrim(coalesce(p->>'fiscal_note_number', '')), 60), ''),
    service_description = nullif(left(btrim(coalesce(p->>'service_description', '')), 1000), ''),
    issue_date          = nullif(p->>'issue_date', '')::date,
    due_date            = nullif(p->>'due_date', '')::date,
    competency_period   = coalesce(nullif(p->>'competency_period', '')::date, competency_period),
    project_id          = prj,
    gross_amount        = round(v, 2),
    net_amount          = round(v, 2)
  where id = n.id;
end $$;

-- ─────────────── 5. Corrigir foto, setor e data (quem lançou) ───────────────
create or replace function public.fix_quick_note(p_id text, p_sector uuid, p_issue date, p_path text default null)
returns void language plpgsql security definer set search_path = public as $$
declare n public.notes_fiscal; foto text := nullif(btrim(coalesce(p_path, '')), '');
begin
  if not public.is_active_user() then raise exception 'Usuário inativo.' using errcode = '42501'; end if;
  select * into n from public.notes_fiscal where id::text = p_id for update;
  if not found then raise exception 'Nota não encontrada.'; end if;
  if n.created_by is distinct from auth.uid() then
    raise exception 'Só quem lançou a nota pode corrigi-la.' using errcode = '42501'; end if;
  if n.status <> 'pendente' or n.launch_status not in ('a_lancar', 'devolvida') then
    raise exception 'Esta nota já está em análise, lançada ou aprovada.' using errcode = '42501'; end if;
  if p_issue is null then raise exception 'Informe a data de emissão.' using errcode = '22023'; end if;
  if foto is not null and foto is distinct from n.fiscal_note_url and split_part(foto, '/', 1) <> auth.uid()::text then
    raise exception 'Foto inválida.' using errcode = '42501'; end if;

  perform set_config('arf.launch_rpc', 'on', true);
  update public.notes_fiscal set
    sector_id         = p_sector,
    issue_date        = p_issue,
    -- a competência acompanha a emissão enquanto ninguém completou a nota
    competency_period = case when n.gross_amount is null then date_trunc('month', p_issue)::date else competency_period end,
    fiscal_note_url   = coalesce(foto, fiscal_note_url),
    launch_status     = 'a_lancar',
    checked_by        = null,
    checked_at        = null,
    launch_note       = null
  where id = n.id;
  perform set_config('arf.launch_rpc', 'off', true);
end $$;

revoke all on function public.note_store_ok(uuid, uuid) from public, anon;
revoke all on function public.complete_note(text, jsonb) from public, anon;
revoke all on function public.fix_quick_note(text, uuid, date, text) from public, anon;
grant execute on function public.note_store_ok(uuid, uuid) to authenticated;
grant execute on function public.complete_note(text, jsonb) to authenticated;
grant execute on function public.fix_quick_note(text, uuid, date, text) to authenticated;
notify pgrst, 'reload schema';
commit;

-- ─────────────── CONFERÊNCIA ───────────────
select 'ok' as arf_114,
  (select count(*) from pg_proc where proname in ('note_store_ok', 'complete_note', 'fix_quick_note')) as funcoes,
  (select string_agg(column_name, ', ') from information_schema.columns where table_schema = 'public' and table_name = 'notes_fiscal'
     and is_nullable = 'NO') as ainda_obrigatorios;
