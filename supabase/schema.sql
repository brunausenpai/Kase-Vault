-- Game Vault — Schema PostgreSQL (Supabase)
-- Cole e execute este script no SQL Editor do seu projeto Supabase.

-- 1. Catálogo próprio de jogos, consoles e acessórios (base que cresce a cada scan validado)
create table if not exists public.games_catalog (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  platform text not null,
  item_type text not null default 'game' check (item_type in ('game', 'console', 'accessory')),
  wikidata_id text,
  cover_url text,
  release_year smallint,
  genres text[] not null default '{}',
  publisher text,
  verified_scans integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Evita duplicatas por (título + plataforma) ignorando maiúsculas/minúsculas
create unique index if not exists games_catalog_title_platform_uidx
  on public.games_catalog (lower(trim(title)), lower(trim(platform)));

create index if not exists games_catalog_platform_idx
  on public.games_catalog (platform);

-- 2. Itens físicos da coleção (por usuário com RLS)
create table if not exists public.collection_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  catalog_id uuid references public.games_catalog(id) on delete set null,
  title text not null,
  platform text not null,
  item_type text not null default 'game' check (item_type in ('game', 'console', 'accessory')),
  edition text not null default 'Padrão',
  region text not null default 'Não informada',
  condition text not null default 'Bom estado',
  has_box boolean not null default true,
  has_manual boolean not null default false,
  is_sealed boolean not null default false,
  cover_url text,
  user_photo_url text,
  release_year smallint,
  notes text not null default '',
  ai_confidence real,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists collection_items_user_id_idx
  on public.collection_items (user_id);

create index if not exists collection_items_catalog_id_idx
  on public.collection_items (catalog_id);

create index if not exists collection_items_platform_title_idx
  on public.collection_items (platform, lower(title));

-- 3. Trigger para manter updated_at sempre atualizado
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists trg_games_catalog_updated_at on public.games_catalog;
create trigger trg_games_catalog_updated_at
  before update on public.games_catalog
  for each row execute function public.set_updated_at();

drop trigger if exists trg_collection_items_updated_at on public.collection_items;
create trigger trg_collection_items_updated_at
  before update on public.collection_items
  for each row execute function public.set_updated_at();

-- 4. Row-Level Security (RLS) ativado em todas as tabelas públicas
alter table public.games_catalog enable row level security;
alter table public.collection_items enable row level security;

drop policy if exists "Catalogo publico somente leitura" on public.games_catalog;
create policy "Catalogo publico somente leitura"
  on public.games_catalog
  for select
  to anon, authenticated
  using (true);

grant select, insert, update, delete on public.collection_items to authenticated;
revoke all on public.collection_items from anon;

drop policy if exists "Usuario le propria colecao" on public.collection_items;
create policy "Usuario le propria colecao"
  on public.collection_items
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Usuario insere na propria colecao" on public.collection_items;
create policy "Usuario insere na propria colecao"
  on public.collection_items
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Usuario atualiza propria colecao" on public.collection_items;
create policy "Usuario atualiza propria colecao"
  on public.collection_items
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Usuario remove da propria colecao" on public.collection_items;
create policy "Usuario remove da propria colecao"
  on public.collection_items
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 5. Edições e variações regionais (Black Label, Greatest Hits, Favoritos, Platinum, Essentials, Blue Label, The Best)
create table if not exists public.game_editions (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid references public.games_catalog(id) on delete cascade,
  serial_code text,
  title text not null,
  platform text not null default 'PS3',
  region text not null,
  edition_label text not null,
  cover_url text,
  release_year smallint,
  publisher text,
  developer text,
  languages text,
  source text not null default 'gametdb',
  created_at timestamptz not null default now()
);

create unique index if not exists game_editions_unique_variant_idx
  on public.game_editions (
    lower(trim(title)),
    lower(trim(platform)),
    lower(trim(region)),
    lower(trim(edition_label)),
    coalesce(serial_code, '')
  );

create index if not exists game_editions_catalog_id_idx on public.game_editions (catalog_id);
create index if not exists game_editions_platform_idx on public.game_editions (platform);
create index if not exists game_editions_platform_title_idx on public.game_editions (platform, title);
create index if not exists game_editions_edition_label_idx on public.game_editions (edition_label);
create index if not exists game_editions_region_idx on public.game_editions (region);
create index if not exists game_editions_serial_idx on public.game_editions (serial_code);

alter table public.game_editions enable row level security;

drop policy if exists "Edicoes publicas somente leitura" on public.game_editions;
create policy "Edicoes publicas somente leitura"
  on public.game_editions
  for select
  to anon, authenticated
  using (true);

-- 6. Lista de Desejos (jogos favoritados da Database por usuário com RLS)
create table if not exists public.wishlist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  edition_id uuid references public.game_editions(id) on delete set null,
  catalog_id uuid references public.games_catalog(id) on delete set null,
  serial_code text,
  title text not null,
  platform text not null default 'PS3',
  edition_label text not null default 'Black Label',
  region text not null default 'NTSC-U (Região 1)',
  cover_url text,
  release_year smallint,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists wishlist_items_user_id_idx
  on public.wishlist_items (user_id);

create index if not exists wishlist_items_catalog_id_idx
  on public.wishlist_items (catalog_id);

create unique index if not exists wishlist_items_unique_idx
  on public.wishlist_items (
    coalesce(user_id::text, ''),
    lower(trim(title)),
    lower(trim(platform)),
    lower(trim(edition_label)),
    lower(trim(region)),
    coalesce(serial_code, '')
  );

alter table public.wishlist_items enable row level security;

grant select, insert, update, delete on public.wishlist_items to authenticated;
revoke all on public.wishlist_items from anon;

drop policy if exists "Wishlist publica somente leitura" on public.wishlist_items;
drop policy if exists "Usuario le propria wishlist" on public.wishlist_items;
create policy "Usuario le propria wishlist"
  on public.wishlist_items
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Usuario insere na propria wishlist" on public.wishlist_items;
create policy "Usuario insere na propria wishlist"
  on public.wishlist_items
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Usuario atualiza propria wishlist" on public.wishlist_items;
create policy "Usuario atualiza propria wishlist"
  on public.wishlist_items
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Usuario remove da propria wishlist" on public.wishlist_items;
create policy "Usuario remove da propria wishlist"
  on public.wishlist_items
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 7. Busca por similaridade (pg_trgm) e código serial normalizado
create extension if not exists pg_trgm with schema extensions;

create index if not exists games_catalog_title_trgm_idx
  on public.games_catalog
  using gin (lower(title) extensions.gin_trgm_ops);

create index if not exists game_editions_title_trgm_idx
  on public.game_editions
  using gin (lower(title) extensions.gin_trgm_ops);

create index if not exists game_editions_serial_norm_idx
  on public.game_editions (regexp_replace(upper(serial_code), '[^A-Z0-9]', '', 'g'))
  where serial_code is not null;

create or replace function public.match_game_edition_smart(
  p_title text default null,
  p_platform text default null,
  p_serial text default null,
  p_edition text default null,
  p_region text default null,
  p_limit int default 5
)
returns setof public.game_editions
language plpgsql
stable
security invoker
set search_path = public, extensions
as $$
declare
  v_serial text := regexp_replace(upper(coalesce(p_serial, '')), '[^A-Z0-9]', '', 'g');
  v_title text := trim(coalesce(p_title, ''));
  v_platform text := trim(coalesce(p_platform, ''));
  v_edition text := lower(trim(coalesce(p_edition, '')));
  v_region text := lower(split_part(trim(coalesce(p_region, '')), ' ', 1));
begin
  if length(v_serial) >= 4 then
    return query
    select e.*
    from public.game_editions e
    where e.serial_code is not null
      and regexp_replace(upper(e.serial_code), '[^A-Z0-9]', '', 'g') = v_serial
    order by
      (case when v_platform <> '' and lower(e.platform) = lower(v_platform) then 0 else 1 end),
      (case when e.cover_url is not null then 0 else 1 end),
      e.title
    limit p_limit;
    if found then
      return;
    end if;
  end if;

  if length(v_title) < 2 then
    return;
  end if;

  return query
  select e.*
  from public.game_editions e
  where (v_platform = '' or lower(v_platform) in ('outro', 'all') or lower(e.platform) = lower(v_platform))
    and (
      lower(e.title) % lower(v_title)
      or lower(e.title) ilike ('%' || lower(v_title) || '%')
    )
  order by
    (
      (case when lower(e.title) = lower(v_title) then 10.0 else 0.0 end)
      + (extensions.similarity(lower(e.title), lower(v_title)) * 8.0)
      + (case when v_edition <> '' and lower(e.edition_label) like ('%' || v_edition || '%') then 2.5 else 0.0 end)
      + (case when v_region <> '' and lower(e.region) like ('%' || v_region || '%') then 1.5 else 0.0 end)
      + (case when e.cover_url is not null then 0.5 else 0.0 end)
    ) desc,
    e.title asc
  limit p_limit;
end;
$$;

create or replace function public.match_catalog_game_smart(
  p_title text,
  p_platform text default null
)
returns setof public.games_catalog
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select c.*
  from public.games_catalog c
  where length(trim(coalesce(p_title, ''))) >= 2
    and (coalesce(trim(p_platform), '') = '' or lower(trim(p_platform)) in ('outro', 'all') or lower(c.platform) = lower(trim(p_platform)))
    and (
      lower(c.title) % lower(trim(p_title))
      or lower(c.title) ilike ('%' || lower(trim(p_title)) || '%')
    )
  order by
    (
      (case when lower(c.title) = lower(trim(p_title)) then 10.0 else 0.0 end)
      + (extensions.similarity(lower(c.title), lower(trim(p_title))) * 8.0)
      + (case when c.cover_url is not null then 0.5 else 0.0 end)
    ) desc,
    c.verified_scans desc,
    c.title asc
  limit 1;
$$;

create or replace function public.search_editions_fuzzy(
  p_query text,
  p_limit int default 12
)
returns setof public.game_editions
language plpgsql
stable
security invoker
set search_path = public, extensions
as $$
declare
  v_q text := trim(coalesce(p_query, ''));
  v_serial text := regexp_replace(upper(v_q), '[^A-Z0-9]', '', 'g');
begin
  if length(v_q) < 2 then
    return;
  end if;

  return query
  select e.*
  from public.game_editions e
  where (
      length(v_serial) >= 4
      and e.serial_code is not null
      and regexp_replace(upper(e.serial_code), '[^A-Z0-9]', '', 'g') like (v_serial || '%')
    )
    or lower(e.title) % lower(v_q)
    or lower(e.title) ilike ('%' || lower(v_q) || '%')
  order by
    (case when length(v_serial) >= 4 and e.serial_code is not null and regexp_replace(upper(e.serial_code), '[^A-Z0-9]', '', 'g') = v_serial then 15.0 else 0.0 end)
    + (case when lower(e.title) like (lower(v_q) || '%') then 5.0 else 0.0 end)
    + (extensions.similarity(lower(e.title), lower(v_q)) * 8.0)
    + (case when e.cover_url is not null then 0.5 else 0.0 end) desc,
    e.title asc
  limit p_limit;
end;
$$;

grant execute on function public.match_game_edition_smart(text, text, text, text, text, int) to anon, authenticated, service_role;
grant execute on function public.match_catalog_game_smart(text, text) to anon, authenticated, service_role;
grant execute on function public.search_editions_fuzzy(text, int) to anon, authenticated, service_role;

-- 8. pgvector (bit(512) HNSW) para match visual de capas + códigos de barras (EAN/UPC)
create extension if not exists vector with schema extensions;

alter table public.game_editions
  add column if not exists barcode text;

alter table public.collection_items
  add column if not exists barcode text;

create index if not exists game_editions_barcode_idx
  on public.game_editions (regexp_replace(trim(barcode), '[^0-9]', '', 'g'))
  where barcode is not null;

create table if not exists public.cover_signatures (
  id uuid primary key default gen_random_uuid(),
  cover_url text not null unique,
  catalog_id uuid references public.games_catalog(id) on delete set null,
  edition_id uuid references public.game_editions(id) on delete set null,
  title text not null,
  platform text not null,
  embedding_bit bit(512) not null,
  created_at timestamptz not null default now()
);

create index if not exists cover_signatures_hnsw_idx
  on public.cover_signatures
  using hnsw (embedding_bit extensions.bit_hamming_ops);

create index if not exists cover_signatures_platform_idx
  on public.cover_signatures (platform);

alter table public.cover_signatures enable row level security;

drop policy if exists "Assinaturas visuais publicas somente leitura" on public.cover_signatures;
create policy "Assinaturas visuais publicas somente leitura"
  on public.cover_signatures
  for select
  to anon, authenticated
  using (true);

grant select on public.cover_signatures to anon, authenticated, service_role;
grant all on public.cover_signatures to service_role;

create or replace function public.match_covers_by_bit(
  p_bits text,
  p_platform text default null,
  p_limit int default 10
)
returns table (
  id uuid,
  cover_url text,
  catalog_id uuid,
  edition_id uuid,
  title text,
  platform text,
  hamming_distance integer,
  similarity real
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    cs.id,
    cs.cover_url,
    cs.catalog_id,
    cs.edition_id,
    cs.title,
    cs.platform,
    (cs.embedding_bit <~> p_bits::bit(512))::integer as hamming_distance,
    (1.0 - ((cs.embedding_bit <~> p_bits::bit(512)) / 512.0))::real as similarity
  from public.cover_signatures cs
  where coalesce(trim(p_platform), '') = ''
    or lower(trim(p_platform)) in ('outro', 'all')
    or lower(cs.platform) = lower(trim(p_platform))
  order by cs.embedding_bit <~> p_bits::bit(512) asc
  limit least(greatest(p_limit, 1), 25);
$$;

create or replace function public.match_game_by_barcode(
  p_barcode text,
  p_limit int default 10
)
returns setof public.game_editions
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with clean as (
    select regexp_replace(coalesce(p_barcode, ''), '[^0-9]', '', 'g') as code
  )
  select e.*
  from public.game_editions e, clean c
  where length(c.code) >= 8
    and e.barcode is not null
    and (
      regexp_replace(e.barcode, '[^0-9]', '', 'g') = c.code
      or (length(c.code) = 13 and left(c.code, 1) = '0' and regexp_replace(e.barcode, '[^0-9]', '', 'g') = right(c.code, 12))
      or (length(c.code) = 12 and regexp_replace(e.barcode, '[^0-9]', '', 'g') = ('0' || c.code))
    )
  order by (case when e.cover_url is not null then 0 else 1 end), e.title asc
  limit least(greatest(p_limit, 1), 20);
$$;

grant execute on function public.match_covers_by_bit(text, text, int) to anon, authenticated, service_role;
grant execute on function public.match_game_by_barcode(text, int) to anon, authenticated, service_role;
