import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  CatalogGame,
  CollectionItem,
  GameEdition,
  ItemType,
  VisualCoverCandidate,
  WishlistItem,
} from "./types";

interface LocalDbShape {
  catalog: CatalogGame[];
  collection: CollectionItem[];
  wishlist?: WishlistItem[];
}

const LOCAL_DB_PATH = path.join(process.cwd(), "data", "local-db.json");

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getStorageMode(): "supabase" | "local" {
  return getSupabaseAdmin() ? "supabase" : "local";
}

async function readLocalDb(): Promise<LocalDbShape> {
  try {
    const raw = await fs.readFile(LOCAL_DB_PATH, "utf-8");
    return JSON.parse(raw) as LocalDbShape;
  } catch {
    return { catalog: [], collection: [] };
  }
}

async function writeLocalDb(db: LocalDbShape): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_DB_PATH), { recursive: true });
  await fs.writeFile(LOCAL_DB_PATH, JSON.stringify(db, null, 2), "utf-8");
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

export async function findCatalogMatch(
  title: string,
  platform: string
): Promise<CatalogGame | null> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "match_catalog_game_smart",
      {
        p_title: title.trim(),
        p_platform: platform.trim() || null,
      }
    );
    if (!rpcError && Array.isArray(rpcData) && rpcData[0]) {
      return rpcData[0] as CatalogGame;
    }

    const { data, error } = await supabase
      .from("games_catalog")
      .select("*")
      .ilike("title", title.trim())
      .ilike("platform", platform.trim())
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("Supabase findCatalogMatch error:", error.message);
      return null;
    }
    return (data as CatalogGame | null) ?? null;
  }

  const db = await readLocalDb();
  return (
    db.catalog.find(
      (g) =>
        normalize(g.title) === normalize(title) &&
        normalize(g.platform) === normalize(platform)
    ) ?? null
  );
}

export async function listCollection(
  userSupabase?: SupabaseClient | null,
  userId?: string | null
): Promise<CollectionItem[]> {
  const adminSupabase = getSupabaseAdmin();
  if (adminSupabase || userSupabase) {
    if (!userSupabase || !userId) {
      return [];
    }
    const { data, error } = await userSupabase
      .from("collection_items")
      .select("*")
      .order("title", { ascending: true });
    if (error) throw new Error(error.message);
    return (data as CollectionItem[]) ?? [];
  }

  const db = await readLocalDb();
  return [...db.collection].sort((a, b) =>
    a.title.localeCompare(b.title, "pt-BR", { sensitivity: "base" })
  );
}

export async function listCatalog(limit = 100): Promise<CatalogGame[]> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data, error } = await supabase
      .from("games_catalog")
      .select("*")
      .order("verified_scans", { ascending: false })
      .order("title", { ascending: true })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data as CatalogGame[]) ?? [];
  }

  const db = await readLocalDb();
  return [...db.catalog]
    .sort((a, b) => b.verified_scans - a.verified_scans)
    .slice(0, limit);
}

export async function getCatalogCounts(): Promise<{
  catalogCount: number;
  editionsCount: number;
}> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const [catRes, edRes] = await Promise.all([
      supabase
        .from("games_catalog")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("game_editions")
        .select("id", { count: "exact", head: true }),
    ]);
    return {
      catalogCount: catRes.count ?? 0,
      editionsCount: edRes.count ?? 0,
    };
  }
  const db = await readLocalDb();
  return { catalogCount: db.catalog.length, editionsCount: db.catalog.length };
}

export async function findEditionMatch(
  title: string,
  platform: string,
  edition?: string,
  region?: string,
  serialCode?: string | null
): Promise<GameEdition | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "match_game_edition_smart",
    {
      p_title: title.trim() || null,
      p_platform: platform.trim() || null,
      p_serial: serialCode?.trim() || null,
      p_edition: edition?.trim() || null,
      p_region: region?.trim() || null,
      p_limit: 5,
    }
  );
  if (!rpcError && Array.isArray(rpcData) && rpcData[0]) {
    return rpcData[0] as GameEdition;
  }

  const { data, error } = await supabase
    .from("game_editions")
    .select("*")
    .ilike("platform", platform.trim())
    .ilike("title", `%${title.trim()}%`)
    .limit(20);

  if (error || !data || data.length === 0) return null;
  const rows = data as GameEdition[];

  // Fallback local se RPC ainda não estiver disponível
  const edNorm = (edition ?? "").toLowerCase();
  const regNorm = (region ?? "").toLowerCase();
  const scored = rows.map((row) => {
    let score = 0;
    if (row.title.toLowerCase() === title.trim().toLowerCase()) score += 4;
    if (edNorm && row.edition_label.toLowerCase().includes(edNorm)) score += 3;
    if (regNorm && row.region.toLowerCase().includes(regNorm.split(" ")[0]))
      score += 2;
    if (row.cover_url) score += 1;
    return { row, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.row ?? null;
}

export async function findBarcodeMatches(
  barcode: string,
  limit = 10
): Promise<GameEdition[]> {
  const clean = barcode.replace(/[^0-9]/g, "");
  if (clean.length < 8) return [];
  const supabase = getSupabaseAdmin();
  if (!supabase) return [];

  const { data, error } = await supabase.rpc("match_game_by_barcode", {
    p_barcode: clean,
    p_limit: limit,
  });
  if (error || !Array.isArray(data)) return [];
  return data as GameEdition[];
}

export async function findVisualCoverMatches(
  embeddingBits: string,
  platform?: string | null,
  limit = 10
): Promise<VisualCoverCandidate[]> {
  const bits = embeddingBits.replace(/[^01]/g, "");
  if (bits.length !== 512) return [];
  const supabase = getSupabaseAdmin();
  if (!supabase) return [];

  const { data, error } = await supabase.rpc("match_covers_by_bit", {
    p_bits: bits,
    p_platform: platform?.trim() || null,
    p_limit: limit,
  });
  if (error || !Array.isArray(data)) return [];
  return data as VisualCoverCandidate[];
}

export async function searchGameEditions(params: {
  q?: string;
  platform?: string;
  edition?: string;
  region?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ rows: GameEdition[]; total: number }> {
  const supabase = getSupabaseAdmin();
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(60, Math.max(12, params.pageSize ?? 24));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  if (!supabase) {
    return { rows: [], total: 0 };
  }

  let query = supabase
    .from("game_editions")
    .select("*", { count: "exact" })
    .order("title", { ascending: true })
    .order("platform", { ascending: true })
    .order("edition_label", { ascending: true });

  if (params.platform && params.platform !== "ALL") {
    query = query.eq("platform", params.platform);
  }
  if (params.edition && params.edition !== "ALL") {
    query = query.eq("edition_label", params.edition);
  }
  if (params.region && params.region !== "ALL") {
    query = query.eq("region", params.region);
  }
  if (params.q?.trim()) {
    const term = params.q.trim();
    query = query.or(`title.ilike.%${term}%,serial_code.ilike.%${term}%`);
  }

  const { data, count, error } = await query.range(from, to);
  if (error) throw new Error(error.message);
  return {
    rows: (data as GameEdition[]) ?? [],
    total: count ?? 0,
  };
}

export interface TitleSuggestion {
  id: string;
  title: string;
  platform: string;
  edition: string | null;
  region: string | null;
  release_year: number | null;
  publisher: string | null;
  cover_url: string | null;
  serial_code: string | null;
  wikidata_id: string | null;
  source: "editions" | "catalog" | "wikidata";
}

export async function searchTitleSuggestions(
  q: string,
  limit = 8
): Promise<TitleSuggestion[]> {
  const term = q.trim();
  if (term.length < 2) return [];

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const [edRes, catRes] = await Promise.all([
      supabase
        .from("game_editions")
        .select(
          "id, title, platform, edition_label, region, release_year, publisher, cover_url, serial_code"
        )
        .or(`title.ilike.%${term}%,serial_code.ilike.%${term}%`)
        .order("title", { ascending: true })
        .limit(limit * 2),
      supabase
        .from("games_catalog")
        .select(
          "id, title, platform, release_year, publisher, cover_url, wikidata_id"
        )
        .ilike("title", `%${term}%`)
        .order("verified_scans", { ascending: false })
        .order("title", { ascending: true })
        .limit(limit),
    ]);

    const results: TitleSuggestion[] = [];
    const seen = new Set<string>();

    // Prioriza títulos únicos por (title + platform + edition + region), começando por correspondência no início do nome
    const edRows = (edRes.data ?? []) as Array<{
      id: string;
      title: string;
      platform: string;
      edition_label: string;
      region: string;
      release_year: number | null;
      publisher: string | null;
      cover_url: string | null;
      serial_code: string | null;
    }>;

    const lowerTerm = term.toLowerCase();
    edRows.sort((a, b) => {
      const aStarts = a.title.toLowerCase().startsWith(lowerTerm) ? 0 : 1;
      const bStarts = b.title.toLowerCase().startsWith(lowerTerm) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      const aUs = a.region.includes("NTSC-U") || a.region.includes("Brasil") ? 0 : 1;
      const bUs = b.region.includes("NTSC-U") || b.region.includes("Brasil") ? 0 : 1;
      return aUs - bUs;
    });

    const appendEditionRows = (rows: typeof edRows) => {
      for (const row of rows) {
        const key = `${row.title.toLowerCase()}|${row.platform.toLowerCase()}|${row.edition_label.toLowerCase()}|${row.region.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          id: row.id,
          title: row.title,
          platform: row.platform,
          edition: row.edition_label,
          region: row.region,
          release_year: row.release_year,
          publisher: row.publisher,
          cover_url: row.cover_url,
          serial_code: row.serial_code,
          wikidata_id: null,
          source: "editions",
        });
        if (results.length >= limit) return true;
      }
      return false;
    };

    if (appendEditionRows(edRows)) return results;

    // Fallback fuzzy (pg_trgm + serial normalizado sem hífen) se o match exato trouxe poucos itens
    if (results.length < limit) {
      const { data: fuzzyEdData } = await supabase.rpc(
        "search_editions_fuzzy",
        { p_query: term, p_limit: limit * 2 }
      );
      if (Array.isArray(fuzzyEdData) && fuzzyEdData.length > 0) {
        if (appendEditionRows(fuzzyEdData as typeof edRows)) return results;
      }
    }

    for (const row of (catRes.data ?? []) as CatalogGame[]) {
      const keyPrefix = `${row.title.toLowerCase()}|${row.platform.toLowerCase()}`;
      const alreadyHasSameTitlePlatform = results.some(
        (r) => `${r.title.toLowerCase()}|${r.platform.toLowerCase()}` === keyPrefix
      );
      if (alreadyHasSameTitlePlatform) continue;
      results.push({
        id: row.id,
        title: row.title,
        platform: row.platform,
        edition: "Padrão",
        region: null,
        release_year: row.release_year,
        publisher: row.publisher,
        cover_url: row.cover_url,
        serial_code: null,
        wikidata_id: row.wikidata_id,
        source: "catalog",
      });
      if (results.length >= limit) break;
    }

    return results;
  }

  const db = await readLocalDb();
  const qLower = term.toLowerCase();
  return db.catalog
    .filter((g) => g.title.toLowerCase().includes(qLower))
    .slice(0, limit)
    .map((g) => ({
      id: g.id,
      title: g.title,
      platform: g.platform,
      edition: "Padrão",
      region: null,
      release_year: g.release_year,
      publisher: g.publisher,
      cover_url: g.cover_url,
      serial_code: null,
      wikidata_id: g.wikidata_id,
      source: "catalog" as const,
    }));
}

export interface SaveCollectionInput {
  title: string;
  platform: string;
  item_type: ItemType;
  edition: string;
  region: string;
  condition: string;
  has_box: boolean;
  has_manual: boolean;
  is_sealed?: boolean;
  cover_url: string | null;
  user_photo_url?: string | null;
  barcode?: string | null;
  release_year: number | null;
  genres?: string[];
  wikidata_id?: string | null;
  publisher?: string | null;
  notes: string;
  ai_confidence: number | null;
}

export async function saveCollectionItem(
  input: SaveCollectionInput,
  userSupabase?: SupabaseClient | null,
  userId?: string | null
): Promise<{ item: CollectionItem; catalog: CatalogGame }> {
  const now = new Date().toISOString();
  const supabase = getSupabaseAdmin();

  if (supabase || userSupabase) {
    if (!userSupabase || !userId) {
      throw new Error("AUTH_REQUIRED");
    }

    const catalogClient = supabase ?? userSupabase;
    // 1. Upsert / treinar a base própria compartilhada games_catalog (admin server-side quando disponível)
    const existing = await findCatalogMatch(input.title, input.platform);
    let catalogRow: CatalogGame;

    if (existing && supabase) {
      const { data, error } = await supabase
        .from("games_catalog")
        .update({
          verified_scans: existing.verified_scans + 1,
          cover_url: input.cover_url || existing.cover_url,
          release_year: input.release_year ?? existing.release_year,
          wikidata_id: input.wikidata_id ?? existing.wikidata_id,
          genres:
            input.genres && input.genres.length > 0
              ? input.genres
              : existing.genres,
          publisher: input.publisher || existing.publisher,
        })
        .eq("id", existing.id)
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      catalogRow = data as CatalogGame;
    } else if (!existing && supabase) {
      const { data, error } = await supabase
        .from("games_catalog")
        .insert({
          title: input.title.trim(),
          platform: input.platform.trim(),
          item_type: input.item_type,
          wikidata_id: input.wikidata_id ?? null,
          cover_url: input.cover_url,
          release_year: input.release_year,
          genres: input.genres ?? [],
          publisher: input.publisher ?? null,
          verified_scans: 1,
        })
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      catalogRow = data as CatalogGame;
    } else if (existing) {
      catalogRow = existing;
    } else {
      const { data } = await catalogClient
        .from("games_catalog")
        .select("*")
        .ilike("title", input.title.trim())
        .ilike("platform", input.platform.trim())
        .limit(1)
        .maybeSingle();
      catalogRow = (data as CatalogGame | null) ?? {
        id: "",
        title: input.title.trim(),
        platform: input.platform.trim(),
        item_type: input.item_type,
        wikidata_id: input.wikidata_id ?? null,
        cover_url: input.cover_url,
        release_year: input.release_year,
        genres: input.genres ?? [],
        publisher: input.publisher ?? null,
        verified_scans: 1,
        created_at: now,
        updated_at: now,
      };
    }

    // 2. Inserir na coleção pessoal com client autenticado do usuário (RLS enforced)
    const { data: itemData, error: itemError } = await userSupabase
      .from("collection_items")
      .insert({
        user_id: userId,
        catalog_id: catalogRow.id || null,
        title: input.title.trim(),
        platform: input.platform.trim(),
        item_type: input.item_type,
        edition: input.edition.trim() || "Padrão",
        region: input.region.trim() || "Não informada",
        condition: input.condition.trim() || "Bom estado",
        has_box: input.has_box,
        has_manual: input.has_manual,
        is_sealed: Boolean(input.is_sealed ?? false),
        cover_url: input.cover_url || catalogRow.cover_url,
        user_photo_url: input.user_photo_url ?? null,
        barcode: input.barcode?.replace(/[^0-9]/g, "") || null,
        release_year: input.release_year ?? catalogRow.release_year,
        notes: input.notes.trim(),
        ai_confidence: input.ai_confidence,
      })
      .select("*")
      .single();

    if (itemError) throw new Error(itemError.message);

    // Ensina automaticamente o código de barras para a edição correspondente caso ainda não esteja salvo
    const cleanBarcode = input.barcode?.replace(/[^0-9]/g, "") || "";
    if (cleanBarcode.length >= 8 && supabase) {
      try {
        await supabase
          .from("game_editions")
          .update({ barcode: cleanBarcode })
          .ilike("title", input.title.trim())
          .ilike("platform", input.platform.trim())
          .is("barcode", null);
      } catch {
        // não bloqueia salvamento
      }
    }

    return { item: itemData as CollectionItem, catalog: catalogRow };
  }

  // Fallback local JSON (permite testar imediatamente sem Supabase configurado)
  const db = await readLocalDb();
  let catalogRow = db.catalog.find(
    (g) =>
      normalize(g.title) === normalize(input.title) &&
      normalize(g.platform) === normalize(input.platform)
  );

  if (catalogRow) {
    catalogRow.verified_scans += 1;
    catalogRow.cover_url = input.cover_url || catalogRow.cover_url;
    catalogRow.release_year = input.release_year ?? catalogRow.release_year;
    catalogRow.wikidata_id = input.wikidata_id ?? catalogRow.wikidata_id;
    if (input.genres && input.genres.length > 0) {
      catalogRow.genres = input.genres;
    }
    catalogRow.updated_at = now;
  } else {
    catalogRow = {
      id: crypto.randomUUID(),
      title: input.title.trim(),
      platform: input.platform.trim(),
      item_type: input.item_type,
      wikidata_id: input.wikidata_id ?? null,
      cover_url: input.cover_url,
      release_year: input.release_year,
      genres: input.genres ?? [],
      publisher: input.publisher ?? null,
      verified_scans: 1,
      created_at: now,
      updated_at: now,
    };
    db.catalog.push(catalogRow);
  }

  const item: CollectionItem = {
    id: crypto.randomUUID(),
    catalog_id: catalogRow.id,
    title: input.title.trim(),
    platform: input.platform.trim(),
    item_type: input.item_type,
    edition: input.edition.trim() || "Padrão",
    region: input.region.trim() || "Não informada",
    condition: input.condition.trim() || "Bom estado",
    has_box: input.has_box,
    has_manual: input.has_manual,
    is_sealed: Boolean(input.is_sealed ?? false),
    cover_url: input.cover_url || catalogRow.cover_url,
    user_photo_url: input.user_photo_url ?? null,
    release_year: input.release_year ?? catalogRow.release_year,
    notes: input.notes.trim(),
    ai_confidence: input.ai_confidence,
    created_at: now,
    updated_at: now,
  };
  db.collection.push(item);
  await writeLocalDb(db);

  return { item, catalog: catalogRow };
}

export async function deleteCollectionItem(
  id: string,
  userSupabase?: SupabaseClient | null,
  userId?: string | null
): Promise<void> {
  const adminSupabase = getSupabaseAdmin();
  if (adminSupabase || userSupabase) {
    if (!userSupabase || !userId) throw new Error("AUTH_REQUIRED");
    const { error } = await userSupabase
      .from("collection_items")
      .delete()
      .eq("id", id);
    if (error) throw new Error(error.message);
    return;
  }

  const db = await readLocalDb();
  db.collection = db.collection.filter((it) => it.id !== id);
  await writeLocalDb(db);
}

export async function updateCollectionItem(
  id: string,
  patch: Partial<Pick<CollectionItem, "is_sealed" | "has_manual" | "has_box" | "condition" | "notes">>,
  userSupabase?: SupabaseClient | null,
  userId?: string | null
): Promise<CollectionItem> {
  const adminSupabase = getSupabaseAdmin();
  if (adminSupabase || userSupabase) {
    if (!userSupabase || !userId) throw new Error("AUTH_REQUIRED");
    const { data, error } = await userSupabase
      .from("collection_items")
      .update(patch)
      .eq("id", id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data as CollectionItem;
  }

  const db = await readLocalDb();
  const item = db.collection.find((it) => it.id === id);
  if (!item) throw new Error("Item não encontrado.");
  Object.assign(item, patch, { updated_at: new Date().toISOString() });
  await writeLocalDb(db);
  return item;
}

export async function listWishlist(
  userSupabase?: SupabaseClient | null,
  userId?: string | null
): Promise<WishlistItem[]> {
  const adminSupabase = getSupabaseAdmin();
  if (adminSupabase || userSupabase) {
    if (!userSupabase || !userId) {
      return [];
    }
    const { data, error } = await userSupabase
      .from("wishlist_items")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data as WishlistItem[]) ?? [];
  }

  const db = await readLocalDb();
  return [...(db.wishlist ?? [])].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
}

export interface AddWishlistInput {
  edition_id?: string | null;
  catalog_id?: string | null;
  serial_code?: string | null;
  title: string;
  platform?: string;
  edition_label?: string;
  region?: string;
  cover_url?: string | null;
  release_year?: number | null;
  notes?: string;
}

export async function toggleWishlistItem(
  input: AddWishlistInput,
  userSupabase?: SupabaseClient | null,
  userId?: string | null
): Promise<{ action: "added" | "removed"; item?: WishlistItem; removedId?: string }> {
  const title = input.title.trim();
  const platform = (input.platform ?? "PS3").trim();
  const editionLabel = (input.edition_label ?? "Black Label").trim();
  const region = (input.region ?? "NTSC-U (Região 1)").trim();
  const serial = (input.serial_code ?? "").trim();

  const adminSupabase = getSupabaseAdmin();
  if (adminSupabase || userSupabase) {
    if (!userSupabase || !userId) throw new Error("AUTH_REQUIRED");
    let query = userSupabase
      .from("wishlist_items")
      .select("id")
      .ilike("title", title)
      .ilike("platform", platform)
      .ilike("edition_label", editionLabel)
      .ilike("region", region);

    if (serial) {
      query = query.eq("serial_code", serial);
    } else {
      query = query.is("serial_code", null);
    }

    const { data: existing } = await query.limit(1).maybeSingle();
    if (existing?.id) {
      const { error } = await userSupabase
        .from("wishlist_items")
        .delete()
        .eq("id", existing.id);
      if (error) throw new Error(error.message);
      return { action: "removed", removedId: existing.id };
    }

    const { data: inserted, error } = await userSupabase
      .from("wishlist_items")
      .insert({
        user_id: userId,
        edition_id: input.edition_id ?? null,
        catalog_id: input.catalog_id ?? null,
        serial_code: serial || null,
        title,
        platform,
        edition_label: editionLabel,
        region,
        cover_url: input.cover_url ?? null,
        release_year: input.release_year ?? null,
        notes: input.notes ?? "",
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return { action: "added", item: inserted as WishlistItem };
  }

  const db = await readLocalDb();
  const wishlist = db.wishlist ?? [];
  const existingIdx = wishlist.findIndex(
    (w) =>
      normalize(w.title) === normalize(title) &&
      normalize(w.platform) === normalize(platform) &&
      normalize(w.edition_label) === normalize(editionLabel) &&
      normalize(w.region) === normalize(region) &&
      (w.serial_code ?? "") === serial
  );

  if (existingIdx >= 0) {
    const [removed] = wishlist.splice(existingIdx, 1);
    db.wishlist = wishlist;
    await writeLocalDb(db);
    return { action: "removed", removedId: removed.id };
  }

  const item: WishlistItem = {
    id: crypto.randomUUID(),
    edition_id: input.edition_id ?? null,
    catalog_id: input.catalog_id ?? null,
    serial_code: serial || null,
    title,
    platform,
    edition_label: editionLabel,
    region,
    cover_url: input.cover_url ?? null,
    release_year: input.release_year ?? null,
    notes: input.notes ?? "",
    created_at: new Date().toISOString(),
  };
  wishlist.unshift(item);
  db.wishlist = wishlist;
  await writeLocalDb(db);
  return { action: "added", item };
}

export async function deleteWishlistItem(
  id: string,
  userSupabase?: SupabaseClient | null,
  userId?: string | null
): Promise<void> {
  const adminSupabase = getSupabaseAdmin();
  if (adminSupabase || userSupabase) {
    if (!userSupabase || !userId) throw new Error("AUTH_REQUIRED");
    const { error } = await userSupabase
      .from("wishlist_items")
      .delete()
      .eq("id", id);
    if (error) throw new Error(error.message);
    return;
  }

  const db = await readLocalDb();
  db.wishlist = (db.wishlist ?? []).filter((w) => w.id !== id);
  await writeLocalDb(db);
}
