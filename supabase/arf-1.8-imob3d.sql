-- =====================================================
-- ARF – Imobilizado 3D (vistoria das lojas)  |  arf-1.8-imob3d.sql  |  v1.8.0
-- Fotos, vídeos e modelos 3D por loja + planta (paredes e equipamentos) usada para montar o 3D.
-- Idempotente: pode rodar de novo. Depende de public.has_perm() (arf-1.7.sql).
-- Ver:    canViewReports   (mesma regra da tela Imobilizado)
-- Editar: canManageAssets  (cadastra fotos, vídeos e a planta)
-- =====================================================

-- Planta de cada loja (uma por loja)
create table if not exists public.store_layouts (
  store_id   uuid primary key references public.projects(id) on delete cascade,
  plan       jsonb not null default '{}'::jsonb,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);

-- Fotos, vídeos e modelos 3D (o arquivo fica no bucket "imobilizado"; aqui só os dados)
create table if not exists public.asset_media (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.projects(id) on delete cascade,
  asset_id    uuid references public.fixed_assets(id) on delete set null,
  kind        text not null check (kind in ('foto','video','modelo3d')),
  tag         text not null default 'geral' check (tag in ('parede','equipamento','geral','fachada','piso_teto')),
  wall_id     text,
  caption     text,
  path        text not null unique,
  mime        text,
  size_bytes  bigint,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists asset_media_store_idx on public.asset_media(store_id);
create index if not exists asset_media_asset_idx on public.asset_media(asset_id);

alter table public.store_layouts enable row level security;
alter table public.asset_media  enable row level security;

drop policy if exists sl_select on public.store_layouts;
drop policy if exists sl_insert on public.store_layouts;
drop policy if exists sl_update on public.store_layouts;
drop policy if exists sl_delete on public.store_layouts;
create policy sl_select on public.store_layouts for select to authenticated using (public.has_perm('canViewReports'));
create policy sl_insert on public.store_layouts for insert to authenticated with check (public.has_perm('canManageAssets'));
create policy sl_update on public.store_layouts for update to authenticated using (public.has_perm('canManageAssets')) with check (public.has_perm('canManageAssets'));
create policy sl_delete on public.store_layouts for delete to authenticated using (public.has_perm('canManageAssets'));

drop policy if exists am_select on public.asset_media;
drop policy if exists am_insert on public.asset_media;
drop policy if exists am_update on public.asset_media;
drop policy if exists am_delete on public.asset_media;
create policy am_select on public.asset_media for select to authenticated using (public.has_perm('canViewReports'));
create policy am_insert on public.asset_media for insert to authenticated with check (public.has_perm('canManageAssets'));
create policy am_update on public.asset_media for update to authenticated using (public.has_perm('canManageAssets')) with check (public.has_perm('canManageAssets'));
create policy am_delete on public.asset_media for delete to authenticated using (public.has_perm('canManageAssets'));

-- updated_at / updated_by da planta
create or replace function public.store_layouts_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists store_layouts_touch on public.store_layouts;
create trigger store_layouts_touch before insert or update on public.store_layouts
  for each row execute function public.store_layouts_touch();

-- Bucket privado (acesso só por URL assinada). 50 MB por arquivo = limite do plano gratuito.
insert into storage.buckets (id, name, public, file_size_limit)
values ('imobilizado', 'imobilizado', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists imob_obj_select on storage.objects;
drop policy if exists imob_obj_insert on storage.objects;
drop policy if exists imob_obj_update on storage.objects;
drop policy if exists imob_obj_delete on storage.objects;
create policy imob_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'imobilizado' and public.has_perm('canViewReports'));
create policy imob_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'imobilizado' and public.has_perm('canManageAssets'));
create policy imob_obj_update on storage.objects for update to authenticated
  using (bucket_id = 'imobilizado' and public.has_perm('canManageAssets'))
  with check (bucket_id = 'imobilizado' and public.has_perm('canManageAssets'));
create policy imob_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'imobilizado' and public.has_perm('canManageAssets'));

-- Conferência
select 'store_layouts' as tabela, count(*) from public.store_layouts
union all select 'asset_media', count(*) from public.asset_media
union all select 'bucket imobilizado', count(*) from storage.buckets where id = 'imobilizado';
