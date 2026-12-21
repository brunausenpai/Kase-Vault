import { NextResponse } from "next/server";
import {
  deleteCollectionItem,
  getStorageMode,
  updateCollectionItem,
} from "@/lib/db";
import { isSupabaseAuthEnabled } from "@/lib/supabase/config";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const NO_CACHE_HEADERS = { "Cache-Control": "private, no-store" };

export async function PATCH(
  request: Request,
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
        { error: "Entre na sua conta para editar este item." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    const body = (await request.json()) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    if (typeof body.is_sealed === "boolean") patch.is_sealed = body.is_sealed;
    if (typeof body.has_manual === "boolean") patch.has_manual = body.has_manual;
    if (typeof body.has_box === "boolean") patch.has_box = body.has_box;
    if (typeof body.condition === "string") patch.condition = body.condition;
    if (typeof body.notes === "string") patch.notes = body.notes;

    const item = await updateCollectionItem(id, patch, userSupabase, user?.id ?? null);
    return NextResponse.json({ item }, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao atualizar item.";
    const status = message === "AUTH_REQUIRED" ? 401 : 500;
    return NextResponse.json(
      { error: status === 401 ? "Faça login para continuar." : message },
      { status, headers: NO_CACHE_HEADERS }
    );
  }
}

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
        { error: "Entre na sua conta para remover este item." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    await deleteCollectionItem(id, userSupabase, user?.id ?? null);
    return NextResponse.json({ ok: true }, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao remover item.";
    const status = message === "AUTH_REQUIRED" ? 401 : 500;
    return NextResponse.json(
      { error: status === 401 ? "Faça login para continuar." : message },
      { status, headers: NO_CACHE_HEADERS }
    );
  }
}
