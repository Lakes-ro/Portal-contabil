-- ================================================================
-- ARF 1.10.1 · Quem pode editar a pendência
-- Substitui a função do trigger pend_guard_trg, que só deixava mudar status e prioridade.
--   · Quem abriu: edita assunto, valor, conta, loja, competência, destinatário etc.
--   · Destinatário: muda só status, prioridade e mês de encerramento.
--   · Remetente, nota vinculada e origem da importação: só administrador.
-- Requer arf-1.10-pendencias.sql. Pode rodar mais de uma vez. Não altera dados.
-- ================================================================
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
  if old.sender_id is distinct from auth.uid() and (
     (new.recipient_id, new.project_id, new.accounting_period, new.subject, new.amount, new.account_code,
      new.subaccount, new.department, new.area, new.due_period)
     is distinct from
     (old.recipient_id, old.project_id, old.accounting_period, old.subject, old.amount, old.account_code,
      old.subaccount, old.department, old.area, old.due_period)) then
    raise exception 'Só quem abriu a pendência pode editar os dados. Você pode mudar a situação e responder.' using errcode = '42501';
  end if;
  return new;
end $$;
