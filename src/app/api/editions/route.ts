import { NextResponse } from "next/server";
import { searchGameEditions } from "@/lib/db";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q") ?? "";
    const platform = searchParams.get("platform") ?? "ALL";
    const edition = searchParams.get("edition") ?? "ALL";
    const region = searchParams.get("region") ?? "ALL";
    const page = Number(searchParams.get("page") ?? "1") || 1;
    const pageSize = Number(searchParams.get("pageSize") ?? "24") || 24;

    const result = await searchGameEditions({
      q,
      platform,
      edition,
      region,
      page,
      pageSize,
    });

    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao consultar edições.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
