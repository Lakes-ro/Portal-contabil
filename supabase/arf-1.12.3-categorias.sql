-- ARF 1.12.3 - quem lança nota pode criar setor/categoria na hora.
-- Idempotente. Troca só a política de INSERT: editar e excluir continuam exigindo "Gerir setores".
drop policy if exists sectors_insert on public.sectors;
create policy sectors_insert on public.sectors for insert to authenticated with check (
  public.is_active_user() and (
    public.has_perm('canManageSectors')
    or (public.has_perm('canCreateNote') and is_active)
  )
);
