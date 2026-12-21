import { NextResponse } from "next/server";
import {
  getStorageMode,
  listWishlist,
  toggleWishlistItem,
  type AddWishlistInput,
} from "@/lib/db";
import { isSupabaseAuthEnabled } from "@/lib/supabase/config";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const NO_CACHE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const { supabase: userSupabase, user } = await getAuthenticatedUser();
    const wishlist = await listWishlist(userSupabase, user?.id ?? null);
    return NextResponse.json({ wishlist }, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao carregar lista de desejos.";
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
        { error: "Entre na sua conta para favoritar jogos na Lista de Desejos." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    const body = (await request.json()) as Partial<AddWishlistInput>;
    if (!body.title?.trim()) {
      return NextResponse.json(
        { error: "Título é obrigatório." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const result = await toggleWishlistItem(
      {
        edition_id: body.edition_id ?? null,
        catalog_id: body.catalog_id ?? null,
        serial_code: body.serial_code ?? null,
        title: body.title,
        platform: body.platform ?? "PS3",
        edition_label: body.edition_label ?? "Black Label",
        region: body.region ?? "NTSC-U (Região 1)",
        cover_url: body.cover_url ?? null,
        release_year: body.release_year ?? null,
        notes: body.notes ?? "",
      },
      userSupabase,
      user?.id ?? null
    );
    return NextResponse.json(result, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao favoritar jogo.";
    const status = message === "AUTH_REQUIRED" ? 401 : 500;
    return NextResponse.json(
      { error: status === 401 ? "Faça login para continuar." : message },
      { status, headers: NO_CACHE_HEADERS }
    );
  }
}
