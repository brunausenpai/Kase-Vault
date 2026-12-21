import { NextResponse } from "next/server";
import {
  getCatalogCounts,
  getStorageMode,
  listCatalog,
  listCollection,
  listWishlist,
  saveCollectionItem,
  type SaveCollectionInput,
} from "@/lib/db";
import { isSupabaseAuthEnabled } from "@/lib/supabase/config";
import { getAuthenticatedUser, toAuthUserSummary } from "@/lib/supabase/server";

const NO_CACHE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const authEnabled = isSupabaseAuthEnabled();
    const { supabase: userSupabase, user } = await getAuthenticatedUser();

    const [collection, catalog, counts, wishlist] = await Promise.all([
      listCollection(userSupabase, user?.id ?? null),
      listCatalog(50),
      getCatalogCounts(),
      listWishlist(userSupabase, user?.id ?? null),
    ]);

    return NextResponse.json(
      {
        storageMode: getStorageMode(),
        authEnabled,
        user: toAuthUserSummary(user),
        integrations: {
          gemini: Boolean(process.env.GEMINI_API_KEY),
          wikidata: true,
          supabase: getStorageMode() === "supabase",
        },
        collection,
        catalog,
        wishlist,
        catalogCount: counts.catalogCount,
        editionsCount: counts.editionsCount,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao carregar coleção.";
    return NextResponse.json(
      { error: message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  try {
    const authEnabled = isSupabaseAuthEnabled();
    const { supabase: userSupabase, user } = await getAuthenticatedUser();

    if ((getStorageMode() === "supabase" || authEnabled) && (!user || !userSupabase)) {
      return NextResponse.json(
        { error: "Entre na sua conta para salvar itens na sua estante." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    const body = (await request.json()) as Partial<SaveCollectionInput>;

    if (!body.title?.trim() || !body.platform?.trim()) {
      return NextResponse.json(
        { error: "Título e plataforma são obrigatórios." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const result = await saveCollectionItem(
      {
        title: body.title,
        platform: body.platform,
        item_type: body.item_type ?? "game",
        edition: body.edition ?? "Padrão",
        region: body.region ?? "Não informada",
        condition: body.condition ?? "Bom estado",
        has_box: Boolean(body.has_box ?? true),
        has_manual: Boolean(body.has_manual ?? false),
        is_sealed: Boolean(body.is_sealed ?? false),
        cover_url: body.cover_url ?? null,
        user_photo_url: body.user_photo_url ?? null,
        barcode: body.barcode ?? null,
        release_year: body.release_year ?? null,
        genres: body.genres ?? [],
        wikidata_id: body.wikidata_id ?? null,
        publisher: body.publisher ?? null,
        notes: body.notes ?? "",
        ai_confidence: body.ai_confidence ?? null,
      },
      userSupabase,
      user?.id ?? null
    );

    return NextResponse.json(result, { status: 201, headers: NO_CACHE_HEADERS });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao salvar item.";
    const status = message === "AUTH_REQUIRED" ? 401 : 500;
    return NextResponse.json(
      { error: status === 401 ? "Faça login para continuar." : message },
      { status, headers: NO_CACHE_HEADERS }
    );
  }
}
