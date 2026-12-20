-- ================================================================
-- ARF 1.9.0 · Foto da nota + limpeza para o lançamento
-- Rodar inteiro no Supabase › SQL Editor. Pode rodar mais de uma vez.
-- ================================================================

-- ─────────────── 1. Bucket privado "notas" (fotos/PDF das notas) ───────────────
-- O arquivo fica em notas/<id do usuário>/<aaaa-mm>/<arquivo>; a nota guarda o caminho
-- em notes_fiscal.fiscal_note_url. Acesso só por URL assinada (1 hora).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notas', 'notas', false, 20971520,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists notas_obj_select on storage.objects;
drop policy if exists notas_obj_insert on storage.objects;
drop policy if exists notas_obj_delete on storage.objects;

-- Ver: quem vê todas as notas / confere / aprova, quem enviou, ou o solicitante da nota.
create policy notas_obj_select on storage.objects for select to authenticated using (
  bucket_id = 'notas' and public.is_active_user() and (
    public.has_perm('canViewAllNotes') or public.has_perm('canCheckNotes') or public.has_perm('canApprove')
    or (storage.foldername(name))[1] = (select auth.uid())::text
    or exists (select 1 from public.notes_fiscal n
               where n.fiscal_note_url = storage.objects.name and n.requester_id = (select auth.uid()))));

-- Enviar: só quem lança notas, e só dentro da própria pasta.
create policy notas_obj_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'notas' and public.is_active_user() and public.has_perm('canCreateNote')
  and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Apagar: o próprio autor (ex.: falha ao gravar a nota) ou administrador.
create policy notas_obj_delete on storage.objects for delete to authenticated using (
  bucket_id = 'notas' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin()));

-- ─────────────── 2. Apagar as 3 pendências de teste (out/2026) ───────────────
-- Só estes 3 ids, para nunca apagar pendências reais se o script rodar de novo.
delete from public.pendency_messages where pendency_id in (
  'ba4d4e12-7aa8-4b2e-8e86-73cb4318afe9','73ccdbf2-814b-4570-b30a-af7289a89937','5bf22ee9-5d97-4de2-b0ca-f72bc11efb8b');
delete from public.internal_pendencies where id in (
  'ba4d4e12-7aa8-4b2e-8e86-73cb4318afe9','73ccdbf2-814b-4570-b30a-af7289a89937','5bf22ee9-5d97-4de2-b0ca-f72bc11efb8b');

-- ─────────────── CONFERÊNCIA ───────────────
select 'ok' as arf_19,
  (select count(*) from storage.buckets where id = 'notas') as bucket_notas,
  (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'notas_obj_%') as politicas,
  (select count(*) from public.internal_pendencies) as pendencias_restantes;
