-- ================================================================
-- ARF · Recolocar uma cópia de segurança num banco NOVO E VAZIO (perda total)
-- Quem roda é o Claude, com o "sim" do Gama. Não há botão para isto, de propósito.
-- Algo apagado por engano NÃO usa este arquivo: compare a cópia com o banco e recoloque só o que falta.
--
-- Ordem:
--   1. Rodar os comandos de copia->'estrutura', na ordem em que estão no arquivo.
--   2. Recriar as contas em auth.users com os MESMOS ids de profiles (a API de administração
--      aceita "id" ao criar a conta). Cada pessoa recebe uma senha nova. Se um gatilho criar
--      o perfil sozinho, esvaziar profiles antes do passo 3.
--   3. create temp table copia(j jsonb);  guardar nela o conteúdo do arquivo e rodar o bloco abaixo.
--   4. Publicar a Edge Function manage-user. Fotos e PDFs (Storage) não vêm na cópia.
-- ================================================================
do $r$
declare t text; linhas jsonb; c record; n bigint; cols text;
begin
  set local session_replication_role = replica;  -- sem gatilhos nem ordem de tabelas
  for t, linhas in select key, value from copia, jsonb_each(j->'tabelas') loop
    execute format('select count(*) from public.%I', t) into n;
    if n > 0 then raise exception 'A tabela % não está vazia. Nada foi alterado.', t; end if;
    -- colunas calculadas não aceitam valor: o banco as recalcula
    select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_attribute
     where attrelid = format('public.%I', t)::regclass and attnum > 0 and not attisdropped and attgenerated = '';
    execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_recordset(null::public.%I, $1)', t, cols, cols, t) using linhas;
    -- próximo número automático continua de onde parou (identity e serial)
    for c in select a.attname, coalesce(pg_get_serial_sequence(format('public.%I', t), a.attname),
                      substring(pg_get_expr(d.adbin, d.adrelid) from $x$nextval\('([^']+)'::regclass\)$x$)) as seq
               from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
              where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped loop
      if c.seq is not null then
        execute format('select setval(%L::regclass, coalesce(max(%I), 0) + 1, false) from public.%I', c.seq, c.attname, t);
      end if;
    end loop;
  end loop;
end $r$;
