import { NextResponse } from "next/server";
import { deleteWishlistItem, getStorageMode } from "@/lib/db";
import { isSupabaseAuthEnabled } from "@/lib/supabase/config";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const NO_CACHE_HEADERS = { "Cache-Control": "private, no-store" };

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "ID inválido." }, { status: 400 });
    }

    const authEnabled = isSupabaseAuthEnabled();
    const { supabase: userSupabase, user } = await getAuthenticatedUser();
    if ((getStorageMode() === "supabase" || authEnabled) && (!user || !userSupabase)) {
      return NextResponse.json(
        { error: "Entre na sua conta para remover da lista de desejos." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    await deleteWishlistItem(id, userSupabase, user?.id ?? null);
    return NextResponse.json({ ok: true }, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao remover da lista de desejos.";
    const status = message === "AUTH_REQUIRED" ? 401 : 500;
    return NextResponse.json(
      { error: status === 401 ? "Faça login para continuar." : message },
      { status, headers: NO_CACHE_HEADERS }
    );
  }
}
