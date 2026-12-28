-- ================================================================
-- ARF 1.13.0 · Cargo Subgerente de Loja
-- Vê só as lojas marcadas no cadastro, igual ao Gerente de Loja.
-- Requer arf-1.10.1-pend-lojas.sql. Pode rodar mais de uma vez. Não apaga dados.
-- ================================================================
begin;

insert into public.roles (key, label, description, is_system, permissions) values
 ('subgerente', 'Subgerente de Loja', 'Vê só a sua loja. Acompanha, comenta e resolve as pendências dela.', true, '{"canSendPend":true}'::jsonb)
on conflict (key) do nothing;

-- Usuário limitado às suas lojas
create or replace function public.store_scoped() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid()
                 and p.role not in ('admin', 'desenvolvedor', 'contador', 'controller', 'gerente_contabilidade')
                 and (p.role in ('gerente', 'subgerente') or exists (select 1 from public.profile_stores s where s.profile_id = p.id)))
$$;
-- Vê e resolve as pendências da loja
create or replace function public.manages_store(p_store uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profile_stores s join public.profiles p on p.id = s.profile_id
                 where s.profile_id = auth.uid() and s.store_id = p_store and p.role in ('gerente', 'subgerente') and p.is_active)
$$;

commit;
notify pgrst, 'reload schema';

-- ─────────────── CONFERÊNCIA ───────────────
select 'ok' as arf_113,
  (select count(*) from public.roles where key = 'subgerente') as papel_1,
  (select count(*) from pg_proc where proname in ('store_scoped', 'manages_store') and prosrc like '%subgerente%') as funcoes_2;
