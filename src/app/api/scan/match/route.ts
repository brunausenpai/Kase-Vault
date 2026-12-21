import { NextResponse } from "next/server";
import {
  findBarcodeMatches,
  findCatalogMatch,
  findEditionMatch,
  findVisualCoverMatches,
  searchTitleSuggestions,
} from "@/lib/db";
import {
  computeTitleMatchScore,
  detectPlatformHint,
  parseOcrAndVisionText,
} from "@/lib/scanParsers";
import { searchWikidataGame } from "@/lib/wikidata";
import type {
  CatalogGame,
  GameEdition,
  ScanPrediction,
  VisualCoverCandidate,
} from "@/lib/types";

interface MatchRequestBody {
  barcode?: string | null;
  serial?: string | null;
  ocrText?: string | null;
  vlmTitle?: string | null;
  platformHint?: string | null;
  editionHint?: string | null;
  regionHint?: string | null;
  embeddingBits?: string | null;
  enginesUsed?: string[];
}

async function lookupExternalBarcodeInfo(
  barcode: string
): Promise<{ title: string; platform: string | null } | null> {
  const clean = barcode.replace(/[^0-9]/g, "");
  if (clean.length < 8) return null;
  try {
    const res = await fetch(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(clean)}`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{ title?: string; brand?: string }>;
    };
    const rawTitle = data.items?.[0]?.title?.trim();
    if (!rawTitle) return null;
    const detectedPlatform = detectPlatformHint(rawTitle);
    const title = rawTitle
      .replace(/\s*[-–|]\s*(playstation\s*\d?|ps[1-5]|xbox\s*(360|one)|nintendo\s*(switch|wii\s*u?)|wii|3ds|ds).*$/i, "")
      .replace(/\s*\([^)]*(edition|sealed|used|ps\d|xbox|switch|wii)[^)]*\)/gi, "")
      .trim();
    return { title: title || rawTitle, platform: detectedPlatform };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as MatchRequestBody;
    const cleanBarcode = body.barcode?.replace(/[^0-9]/g, "") || null;
    const hints = parseOcrAndVisionText(body.ocrText, body.vlmTitle);

    const rawPlatformHint = body.platformHint
      ? detectPlatformHint(body.platformHint) || body.platformHint.trim()
      : null;
    const platformHint = rawPlatformHint || hints.platform || null;
    const editionHint = body.editionHint?.trim() || hints.edition || null;
    const regionHint = body.regionHint?.trim() || hints.region || null;
    const serialHint = body.serial?.trim() || hints.serialCode || null;

    // 1. Executa em paralelo: Barcode DB, Serial DB, Visual Embedding (CLIP pgvector), e pista de UPC externa se necessário
    const [barcodeRows, serialEdition, visualRaw] = await Promise.all([
      cleanBarcode ? findBarcodeMatches(cleanBarcode, 6) : Promise.resolve([]),
      serialHint
        ? findEditionMatch("", platformHint || "", editionHint || undefined, regionHint || undefined, serialHint)
        : Promise.resolve(null),
      body.embeddingBits && body.embeddingBits.replace(/[^01]/g, "").length === 512
        ? findVisualCoverMatches(body.embeddingBits, platformHint, 12)
        : Promise.resolve([] as VisualCoverCandidate[]),
    ]);

    // Se havia código de barras sem match local ainda, tenta pista gratuita no UPCitemdb
    let barcodeInfo: { title: string; platform: string | null } | null = null;
    if (cleanBarcode && barcodeRows.length === 0) {
      barcodeInfo = await lookupExternalBarcodeInfo(cleanBarcode);
    }
    const effectivePlatformHint = barcodeInfo?.platform || platformHint;
    const barcodeTitleHint = barcodeInfo?.title ?? null;

    // Reordena visualCandidates priorizando se algum nome bate com pista de OCR/VLM
    const textHintAll = [
      barcodeTitleHint ?? "",
      ...hints.titleCandidates,
    ]
      .join(" ")
      .toLowerCase();

    const visualCandidates = [...visualRaw].sort((a, b) => {
      const aWords = a.title.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
      const bWords = b.title.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
      const aHit = aWords.some((w) => textHintAll.includes(w)) ? 0.08 : 0;
      const bHit = bWords.some((w) => textHintAll.includes(w)) ? 0.08 : 0;
      return b.similarity + bHit - (a.similarity + aHit);
    });

    // 2. Define melhor edição/catálogo por ordem de confiabilidade:
    //    Barcode DB -> UPCitemdb externa -> Serial estruturado -> CLIP Visual (>= 0.70) -> VLM / OCR validado
    let matchedEdition: GameEdition | null = barcodeRows[0] ?? null;
    let matchedCatalog: CatalogGame | null = null;
    let fallbackCoverFromCatalog: string | null = null;
    let confidence = 0.55;
    let matchedVia = "";

    if (barcodeRows[0]) {
      confidence = 0.98;
      matchedVia = "Código de Barras";
    } else if (barcodeTitleHint) {
      const [ed, cat] = await Promise.all([
        findEditionMatch(
          barcodeTitleHint,
          effectivePlatformHint || "",
          editionHint || undefined,
          regionHint || undefined,
          serialHint
        ),
        findCatalogMatch(barcodeTitleHint, effectivePlatformHint || ""),
      ]);
      if (ed && computeTitleMatchScore(barcodeTitleHint, ed.title) >= 0.72) {
        matchedEdition = ed;
      }
      if (cat && computeTitleMatchScore(barcodeTitleHint, cat.title) >= 0.72) {
        matchedCatalog = cat;
      }
      // Se não há edição exata na plataforma do código de barras (ex: Switch), tenta pegar capa do mesmo título em outro console
      if (!matchedEdition && !matchedCatalog) {
        const crossCat = await findCatalogMatch(barcodeTitleHint, "");
        if (crossCat && computeTitleMatchScore(barcodeTitleHint, crossCat.title) >= 0.85) {
          fallbackCoverFromCatalog = crossCat.cover_url;
        }
      }
      confidence = matchedEdition || matchedCatalog ? 0.94 : 0.85;
      matchedVia = "Código de Barras EAN/UPC + Catálogo";
    } else if (serialEdition) {
      matchedEdition = serialEdition;
      confidence = 0.96;
      matchedVia = `Serial ${serialEdition.serial_code || serialHint}`;
    } else if (visualCandidates[0] && visualCandidates[0].similarity >= 0.82) {
      const topVisual = visualCandidates[0];
      const [edFromVisual, catFromVisual] = await Promise.all([
        findEditionMatch(
          topVisual.title,
          topVisual.platform,
          editionHint || undefined,
          regionHint || undefined
        ),
        findCatalogMatch(topVisual.title, topVisual.platform),
      ]);
      matchedEdition = edFromVisual;
      matchedCatalog = catFromVisual;
      confidence = Math.min(0.97, topVisual.similarity);
      matchedVia = "Match Visual CLIP";
    } else {
      // Testa pistas de texto (VLM -> melhores linhas do OCR), exigindo rigor semântico mínimo para evitar falsos positivos
      const textQueries = [
        ...(body.vlmTitle ? [body.vlmTitle.trim()] : []),
        ...hints.titleCandidates,
      ].filter((q, idx, arr) => q.length >= 4 && arr.indexOf(q) === idx);

      let textBestScore = 0;
      for (const q of textQueries.slice(0, 8)) {
        const isVlmQuery = Boolean(body.vlmTitle && q === body.vlmTitle.trim());
        const minScore = isVlmQuery ? 0.58 : 0.72;
        let ed = await findEditionMatch(
          q,
          effectivePlatformHint || "",
          editionHint || undefined,
          regionHint || undefined,
          serialHint
        );
        if ((!ed || computeTitleMatchScore(q, ed.title) < minScore) && isVlmQuery && effectivePlatformHint) {
          ed = await findEditionMatch(q, "", editionHint || undefined, regionHint || undefined, serialHint);
        }
        const edScore = ed ? computeTitleMatchScore(q, ed.title) : 0;
        if (ed && edScore >= minScore) {
          matchedEdition = ed;
          textBestScore = edScore;
          confidence = isVlmQuery ? Math.max(0.84, edScore * 0.92) : Math.max(0.78, edScore * 0.92);
          matchedVia = isVlmQuery ? "WebGPU IA + pg_trgm" : "OCR + pg_trgm";
          break;
        }
        let cat = await findCatalogMatch(q, effectivePlatformHint || "");
        if ((!cat || computeTitleMatchScore(q, cat.title) < minScore) && isVlmQuery && effectivePlatformHint) {
          cat = await findCatalogMatch(q, "");
        }
        const catScore = cat ? computeTitleMatchScore(q, cat.title) : 0;
        if (cat && catScore >= minScore) {
          matchedCatalog = cat;
          textBestScore = catScore;
          confidence = isVlmQuery ? Math.max(0.8, catScore * 0.9) : Math.max(0.74, catScore * 0.88);
          matchedVia = isVlmQuery ? "WebGPU IA + Catálogo" : "OCR + pg_trgm";
          break;
        }
      }

      // Se o CLIP Visual estiver forte (>= 0.70) e o texto não teve match quase exato (>= 0.86), prioriza o CLIP
      const topVisual = visualCandidates[0];
      if (topVisual && topVisual.similarity >= 0.70 && textBestScore < 0.86) {
        const [edFromVisual, catFromVisual] = await Promise.all([
          findEditionMatch(
            topVisual.title,
            topVisual.platform,
            editionHint || undefined,
            regionHint || undefined
          ),
          findCatalogMatch(topVisual.title, topVisual.platform),
        ]);
        matchedEdition = edFromVisual;
        matchedCatalog = catFromVisual;
        confidence = Math.min(0.95, topVisual.similarity);
        matchedVia = "Match Visual CLIP";
      } else if (topVisual && !matchedEdition && !matchedCatalog && topVisual.similarity >= 0.56) {
        matchedCatalog = await findCatalogMatch(topVisual.title, topVisual.platform);
        confidence = topVisual.similarity;
        matchedVia = "Sugestão Visual CLIP";
      }
    }

    if (matchedEdition && !matchedCatalog) {
      matchedCatalog = await findCatalogMatch(
        matchedEdition.title,
        matchedEdition.platform
      );
    }

    // Fallback final via sugestões / Wikidata se ainda não encontrou nada na base
    const resolvedTitle =
      matchedEdition?.title ||
      matchedCatalog?.title ||
      barcodeTitleHint ||
      visualCandidates[0]?.title ||
      body.vlmTitle?.trim() ||
      hints.titleCandidates[0] ||
      "Item não identificado";

    const skipGenericSuggest = Boolean(barcodeTitleHint && !matchedEdition && !matchedCatalog);
    const [suggestions, wikidataResults] = await Promise.all([
      !matchedEdition && !skipGenericSuggest && resolvedTitle !== "Item não identificado"
        ? searchTitleSuggestions(resolvedTitle, 4)
        : Promise.resolve([]),
      resolvedTitle !== "Item não identificado"
        ? searchWikidataGame(resolvedTitle)
        : Promise.resolve([]),
    ]);

    const bestWiki = wikidataResults[0] ?? null;
    const rawSuggest = suggestions[0] ?? null;
    const bestSuggest =
      rawSuggest && computeTitleMatchScore(resolvedTitle, rawSuggest.title) >= 0.72
        ? rawSuggest
        : null;

    const noteParts: string[] = [];
    if (matchedVia) noteParts.push(`Detectado via ${matchedVia}`);
    if (body.enginesUsed?.length) noteParts.push(`Motores: ${body.enginesUsed.join(" + ")}`);
    if (cleanBarcode) noteParts.push(`EAN/UPC: ${cleanBarcode}`);

    const prediction: ScanPrediction = {
      title:
        matchedEdition?.title ||
        matchedCatalog?.title ||
        bestSuggest?.title ||
        bestWiki?.title ||
        resolvedTitle,
      platform:
        matchedEdition?.platform ||
        matchedCatalog?.platform ||
        bestSuggest?.platform ||
        effectivePlatformHint ||
        visualCandidates[0]?.platform ||
        "PS3",
      item_type: matchedCatalog?.item_type ?? "game",
      edition:
        matchedEdition?.edition_label ||
        bestSuggest?.edition ||
        editionHint ||
        "Black Label",
      region:
        matchedEdition?.region ||
        bestSuggest?.region ||
        regionHint ||
        "NTSC-U (Região 1)",
      condition: "Bom estado",
      has_box: true,
      has_manual: false,
      is_sealed: false,
      release_year:
        matchedEdition?.release_year ??
        matchedCatalog?.release_year ??
        bestSuggest?.release_year ??
        bestWiki?.release_year ??
        null,
      publisher:
        matchedEdition?.publisher ||
        matchedCatalog?.publisher ||
        bestSuggest?.publisher ||
        null,
      genres: matchedCatalog?.genres ?? [],
      notes: noteParts.join(" | "),
      ai_confidence: confidence,
      serial_code: matchedEdition?.serial_code || serialHint || bestSuggest?.serial_code || null,
      barcode: cleanBarcode,
      cover_url:
        matchedEdition?.cover_url ||
        matchedCatalog?.cover_url ||
        fallbackCoverFromCatalog ||
        visualCandidates[0]?.cover_url ||
        bestSuggest?.cover_url ||
        bestWiki?.cover_url ||
        null,
      wikidata_match: bestWiki,
      catalog_match: matchedCatalog,
      edition_match: matchedEdition,
      visual_candidates: barcodeRows[0] || barcodeTitleHint ? [] : visualCandidates.slice(0, 6),
      alternatives: wikidataResults.slice(1),
    };

    return NextResponse.json({
      prediction,
      debug: {
        matchedVia,
        serialHint,
        platformHint,
        barcode: cleanBarcode,
        barcodeTitleHint,
        ocrCandidates: hints.titleCandidates,
        visualCount: visualCandidates.length,
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao combinar resultados do scanner.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
