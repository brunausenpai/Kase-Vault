import { NextResponse } from "next/server";
import { searchTitleSuggestions, type TitleSuggestion } from "@/lib/db";
import { searchWikidataGame } from "@/lib/wikidata";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") ?? "").trim();

    if (q.length < 2) {
      return NextResponse.json({ suggestions: [] });
    }

    const dbResults = await searchTitleSuggestions(q, 8);
    const suggestions: TitleSuggestion[] = [...dbResults];

    // Se a base local trouxe poucos resultados (ex: jogos de PS2, Wii, SNES, N64), complementa com Wikidata
    if (suggestions.length < 5) {
      const wikiMatches = await searchWikidataGame(q);
      for (const w of wikiMatches) {
        const exists = suggestions.some(
          (s) => s.title.toLowerCase() === w.title.toLowerCase()
        );
        if (exists) continue;
        suggestions.push({
          id: `wiki-${w.wikidata_id}`,
          title: w.title,
          platform: "",
          edition: null,
          region: null,
          release_year: w.release_year,
          publisher: null,
          cover_url: w.cover_url,
          serial_code: null,
          wikidata_id: w.wikidata_id,
          source: "wikidata",
        });
        if (suggestions.length >= 8) break;
      }
    }

    return NextResponse.json({ suggestions });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao buscar sugestões.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
