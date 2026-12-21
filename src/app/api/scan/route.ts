import { NextResponse } from "next/server";
import { identifyMediaWithGemini } from "@/lib/gemini";
import { searchWikidataGame } from "@/lib/wikidata";
import { findCatalogMatch, findEditionMatch } from "@/lib/db";
import type { ScanPrediction } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("image");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Envie uma foto no campo 'image'." },
        { status: 400 }
      );
    }

    if (!file.type.startsWith("image/")) {
      return NextResponse.json(
        { error: "Arquivo inválido. Envie uma imagem (JPG, PNG ou WebP)." },
        { status: 400 }
      );
    }

    const bytes = await file.arrayBuffer();
    const base64 = Buffer.from(bytes).toString("base64");

    const vision = await identifyMediaWithGemini(base64, file.type);

    const [initialCatalogMatch, editionMatch, wikidataResults] = await Promise.all([
      findCatalogMatch(vision.title, vision.platform),
      vision.item_type === "game"
        ? findEditionMatch(
            vision.title,
            vision.platform,
            vision.edition,
            vision.region,
            vision.serial_code
          )
        : Promise.resolve(null),
      vision.item_type === "game" || vision.item_type === "console"
        ? searchWikidataGame(vision.title)
        : Promise.resolve([]),
    ]);

    const catalogMatch =
      initialCatalogMatch ??
      (editionMatch
        ? await findCatalogMatch(editionMatch.title, editionMatch.platform)
        : null);

    const bestWiki = wikidataResults[0] ?? null;

    const prediction: ScanPrediction = {
      ...vision,
      title:
        editionMatch?.title ||
        catalogMatch?.title ||
        bestWiki?.title ||
        vision.title,
      platform:
        editionMatch?.platform ||
        catalogMatch?.platform ||
        vision.platform,
      edition: editionMatch?.edition_label || vision.edition,
      region:
        vision.region === "Não legível na foto" && editionMatch?.region
          ? editionMatch.region
          : vision.region,
      serial_code: editionMatch?.serial_code || vision.serial_code || null,
      release_year:
        editionMatch?.release_year ??
        catalogMatch?.release_year ??
        bestWiki?.release_year ??
        vision.release_year,
      publisher:
        editionMatch?.publisher || catalogMatch?.publisher || vision.publisher,
      cover_url:
        catalogMatch?.cover_url ||
        editionMatch?.cover_url ||
        bestWiki?.cover_url ||
        null,
      wikidata_match: bestWiki,
      catalog_match: catalogMatch,
      edition_match: editionMatch,
      alternatives: wikidataResults.slice(1),
    };

    return NextResponse.json({ prediction });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao processar a imagem.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
