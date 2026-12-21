-- ================================================================
-- ARF 1.9.1 · Correções da auditoria de uso
--   1. Corrigir e reenviar nota devolvida (quem lançou)      → resubmit_note
--   2. Anexar foto depois do lançamento                       → set_note_photo
--   3. Quem lançou a nota vê a foto mesmo se outra pessoa anexou
--   4. Lojas: nomes com acento e duplicata de Itaboraí encerrada
-- Rodar inteiro no Supabase › SQL Editor. Pode rodar mais de uma vez.
-- Requer arf-1.7.sql e arf-1.9.sql já aplicados.
-- ================================================================

-- ─────────────── 1. Corrigir e reenviar nota ───────────────
-- Quem lançou (ou admin) corrige uma nota que ainda não foi aprovada e que está
-- "a lançar" ou "devolvida". Ao salvar, ela volta para "a lançar" na Conferência.
create or replace function public.resubmit_note(p_id text, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  n public.notes_fiscal;
  v numeric := nullif(p->>'gross_amount', '')::numeric;
  dg text := regexp_replace(coalesce(p->>'emitter_cnpj', ''), '\D', '', 'g');
  foto text := nullif(btrim(coalesce(p->>'fiscal_note_url', '')), '');
  prj uuid := nullif(p->>'project_id', '')::uuid;
begin
  if not public.is_active_user() then raise exception 'Usuário inativo.' using errcode = '42501'; end if;
  select * into n from public.notes_fiscal where id::text = p_id for update;
  if not found then raise exception 'Nota não encontrada.'; end if;
  if n.created_by is distinct from auth.uid() and not public.is_admin() then
    raise exception 'Só quem lançou a nota pode corrigi-la.' using errcode = '42501'; end if;
  if n.status <> 'pendente' then
    raise exception 'Esta nota já foi aprovada ou paga e não pode mais ser corrigida.' using errcode = '42501'; end if;
  if coalesce(n.launch_status, 'a_lancar') not in ('a_lancar', 'devolvida') then
    raise exception 'Esta nota já está em análise ou lançada na Conferência.' using errcode = '42501'; end if;
  if v is null or v <= 0 then raise exception 'Informe o valor da nota.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p->>'emitter_name', ''))) < 2 then raise exception 'Informe o emitente.' using errcode = '22023'; end if;
  if char_length(dg) not in (11, 14) then raise exception 'CPF/CNPJ do emitente inválido.' using errcode = '22023'; end if;
  if prj is null or not exists (select 1 from public.projects where id = prj) then
    raise exception 'Loja inválida.' using errcode = '22023'; end if;
  if foto is not null and foto is distinct from n.fiscal_note_url
     and split_part(foto, '/', 1) <> auth.uid()::text then
    raise exception 'Foto inválida.' using errcode = '42501'; end if;

  perform set_config('arf.launch_rpc', 'on', true);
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
    net_amount          = round(v, 2),
    fiscal_note_url     = coalesce(foto, fiscal_note_url),
    launch_status       = 'a_lancar',
    checked_by          = null,
    checked_at          = null,
    launch_note         = null
  where id = n.id;
  perform set_config('arf.launch_rpc', 'off', true);
end $$;

-- ─────────────── 2. Anexar foto depois ───────────────
-- Quem lançou (enquanto a nota não foi lançada no sistema contábil) ou quem confere/aprova.
-- O arquivo tem de estar na pasta do próprio usuário no bucket "notas".
create or replace function public.set_note_photo(p_id text, p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare n public.notes_fiscal; f text := nullif(btrim(coalesce(p_path, '')), '');
begin
  if not public.is_active_user() then raise exception 'Usuário inativo.' using errcode = '42501'; end if;
  if f is null or split_part(f, '/', 1) <> auth.uid()::text then raise exception 'Foto inválida.' using errcode = '42501'; end if;
  select * into n from public.notes_fiscal where id::text = p_id for update;
  if not found then raise exception 'Nota não encontrada.'; end if;
  if n.status = 'cancelada' then raise exception 'Nota cancelada.' using errcode = '42501'; end if;
  if not (public.has_perm('canCheckNotes') or public.has_perm('canApprove')
          or (n.created_by = auth.uid() and coalesce(n.launch_status, 'a_lancar') <> 'lancada')) then
    raise exception 'Sem permissão para anexar foto a esta nota.' using errcode = '42501'; end if;
  update public.notes_fiscal set fiscal_note_url = f where id = n.id;
end $$;

revoke all on function public.resubmit_note(text, jsonb) from public, anon;
revoke all on function public.set_note_photo(text, text) from public, anon;
grant execute on function public.resubmit_note(text, jsonb) to authenticated;
grant execute on function public.set_note_photo(text, text) to authenticated;

-- ─────────────── 3. Quem lançou vê a foto da própria nota ───────────────
drop policy if exists notas_obj_select_autor on storage.objects;
create policy notas_obj_select_autor on storage.objects for select to authenticated using (
  bucket_id = 'notas' and public.is_active_user()
  and exists (select 1 from public.notes_fiscal n
              where n.fiscal_note_url = storage.objects.name and n.created_by = (select auth.uid())));

-- ─────────────── 4. Lojas ───────────────
update public.projects set name = 'Macaé'         where name = 'Macae';
update public.projects set name = 'Niterói'       where name = 'Niteroi';
update public.projects set name = 'Campos Centro' where name = 'Campos centro';
update public.projects set name = 'Campos Escola' where name = 'Campos escola';
-- "Loja Itaboraí" é cópia de "Itaboraí": fica encerrada (some do Lançar nota), só se não tiver notas.
update public.projects p set status = 'encerrado'
 where p.name = 'Loja Itaboraí' and p.status = 'ativo'
   and exists (select 1 from public.projects where name = 'Itaboraí' and id <> p.id)
   and not exists (select 1 from public.notes_fiscal where project_id = p.id);

-- ─────────────── CONFERÊNCIA ───────────────
select 'ok' as arf_191,
  (select count(*) from pg_proc where proname in ('resubmit_note', 'set_note_photo')) as funcoes,
  (select string_agg(name || ' (' || status || ')', ', ' order by name) from public.projects) as lojas;
