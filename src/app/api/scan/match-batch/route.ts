import { NextResponse } from "next/server";
import {
  findBarcodeMatches,
  findCatalogMatch,
  findEditionMatch,
  findVisualCoverMatches,
} from "@/lib/db";
import {
  computeTitleMatchScore,
  detectEditionHint,
  detectPlatformHint,
  detectRegionHint,
  extractAllSerialCodes,
  parseOcrAndVisionText,
} from "@/lib/scanParsers";
import type { BatchScanCandidate } from "@/lib/types";

interface MatchBatchBody {
  barcodes?: string[];
  ocrTexts?: string[];
  vlmText?: string | null;
  regionClips?: Array<{ label: string; bits: string }>;
  platformHint?: string | null;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as MatchBatchBody;
    const barcodes = (body.barcodes ?? [])
      .map((b) => b.replace(/[^0-9]/g, ""))
      .filter((b, i, a) => b.length >= 8 && a.indexOf(b) === i);
    const ocrTexts = (body.ocrTexts ?? []).filter((t) => t?.trim());
    const combinedOcr = [body.vlmText ?? "", ...ocrTexts].join("\n");

    const rawPlatformHint = body.platformHint
      ? detectPlatformHint(body.platformHint) || body.platformHint.trim()
      : null;
    const globalPlatformHint =
      rawPlatformHint || detectPlatformHint(combinedOcr);
    const globalEditionHint = detectEditionHint(combinedOcr);
    const globalRegionHint = detectRegionHint(combinedOcr, null);
    const serials = extractAllSerialCodes(combinedOcr);

    const candidateMap = new Map<string, BatchScanCandidate>();

    const upsertCandidate = (cand: Omit<BatchScanCandidate, "key" | "selected">) => {
      const key = `${cand.title.trim().toLowerCase()}|${cand.platform.trim().toLowerCase()}`;
      const existing = candidateMap.get(key);
      if (existing) {
        existing.confidence = Math.min(0.99, Math.max(existing.confidence, cand.confidence) + 0.08);
        if (!existing.matched_via.includes(cand.matched_via)) {
          existing.matched_via = `${existing.matched_via} + ${cand.matched_via}`;
        }
        existing.cover_url = existing.cover_url || cand.cover_url;
        existing.serial_code = existing.serial_code || cand.serial_code;
        existing.barcode = existing.barcode || cand.barcode;
        return;
      }
      candidateMap.set(key, {
        ...cand,
        key,
        selected: true,
      });
    };

    // 1. Códigos de barras detectados na imagem
    if (barcodes.length > 0) {
      const bcResults = await Promise.all(
        barcodes.slice(0, 8).map(async (bc) => ({
          bc,
          rows: await findBarcodeMatches(bc, 2),
        }))
      );
      for (const { bc, rows } of bcResults) {
        const ed = rows[0];
        if (!ed) continue;
        upsertCandidate({
          title: ed.title,
          platform: ed.platform,
          item_type: "game",
          edition: ed.edition_label,
          region: ed.region,
          serial_code: ed.serial_code,
          barcode: bc,
          cover_url: ed.cover_url,
          release_year: ed.release_year,
          publisher: ed.publisher,
          genres: [],
          confidence: 0.98,
          matched_via: "Código de Barras",
          wikidata_id: null,
        });
      }
    }

    // 2. Códigos seriais de lombadas (BCUS98111, BLUS30443, SLUS..., CUSA..., etc.)
    if (serials.length > 0) {
      const serialResults = await Promise.all(
        serials.slice(0, 16).map((s) =>
          findEditionMatch("", globalPlatformHint || "", undefined, undefined, s)
        )
      );
      for (let i = 0; i < serialResults.length; i++) {
        const ed = serialResults[i];
        if (!ed) continue;
        upsertCandidate({
          title: ed.title,
          platform: ed.platform,
          item_type: "game",
          edition: ed.edition_label,
          region: ed.region,
          serial_code: ed.serial_code || serials[i],
          barcode: ed.barcode ?? null,
          cover_url: ed.cover_url,
          release_year: ed.release_year,
          publisher: ed.publisher,
          genres: [],
          confidence: 0.96,
          matched_via: `Serial ${ed.serial_code || serials[i]}`,
          wikidata_id: null,
        });
      }
    }

    // 3. Regiões CLIP para múltiplas capas na mesma foto
    const validRegions = (body.regionClips ?? [])
      .filter((r) => r.bits && r.bits.replace(/[^01]/g, "").length === 512)
      .slice(0, 12);

    if (validRegions.length > 0) {
      const clipHits = await Promise.all(
        validRegions.map((r) => findVisualCoverMatches(r.bits, null, 2))
      );
      for (const hits of clipHits) {
        const top = hits[0];
        if (!top || top.similarity < 0.71) continue;
        const [ed, cat] = await Promise.all([
          findEditionMatch(top.title, top.platform, globalEditionHint || undefined, globalRegionHint || undefined),
          findCatalogMatch(top.title, top.platform),
        ]);
        upsertCandidate({
          title: ed?.title || cat?.title || top.title,
          platform: ed?.platform || cat?.platform || top.platform,
          item_type: cat?.item_type ?? "game",
          edition: ed?.edition_label || globalEditionHint || "Black Label",
          region: ed?.region || globalRegionHint || "NTSC-U (Região 1)",
          serial_code: ed?.serial_code ?? null,
          barcode: ed?.barcode ?? null,
          cover_url: ed?.cover_url || cat?.cover_url || top.cover_url,
          release_year: ed?.release_year ?? cat?.release_year ?? null,
          publisher: ed?.publisher || cat?.publisher || null,
          genres: cat?.genres ?? [],
          confidence: Math.min(0.96, top.similarity),
          matched_via: "CLIP Visual",
          wikidata_id: cat?.wikidata_id ?? null,
        });
      }
    }

    // 4. Linhas individuais de OCR (0°, -90°, +90°) e WebGPU VLM — crucial para lombadas enfileiradas
    const lineQueries: Array<{ query: string; linePlatform: string | null; isVlm: boolean }> = [];
    const seenQ = new Set<string>();

    if (body.vlmText?.trim()) {
      for (const line of body.vlmText.split(/[\r\n;]+/)) {
        const cleanTitle = line.split("|")[0]?.trim() || "";
        const linePlat = detectPlatformHint(line);
        const low = cleanTitle.toLowerCase();
        if (cleanTitle.length >= 4 && !seenQ.has(low)) {
          seenQ.add(low);
          lineQueries.push({ query: cleanTitle, linePlatform: linePlat, isVlm: true });
        }
      }
    }

    for (const rawBlock of ocrTexts) {
      const parsed = parseOcrAndVisionText(rawBlock, null);
      for (const q of parsed.titleCandidates) {
        const low = q.toLowerCase();
        if (q.length >= 4 && !seenQ.has(low)) {
          seenQ.add(low);
          lineQueries.push({
            query: q,
            linePlatform: detectPlatformHint(q) || parsed.platform,
            isVlm: false,
          });
        }
      }
    }

    // Consulta em lotes pequenos até 44 linhas limpas (priorizando linhas alfabéticas longas)
    lineQueries.sort((a, b) => {
      if (a.isVlm !== b.isVlm) return a.isVlm ? -1 : 1;
      const aAlpha = (a.query.match(/[a-zA-Z0-9]/g) ?? []).length;
      const bAlpha = (b.query.match(/[a-zA-Z0-9]/g) ?? []).length;
      return bAlpha - aAlpha;
    });

    type RawOcrHit = Omit<BatchScanCandidate, "key" | "selected"> & {
      queryUsed: string;
      hadExplicitPlatform: boolean;
    };
    const rawOcrHits: RawOcrHit[] = [];

    for (let i = 0; i < Math.min(lineQueries.length, 44); i += 4) {
      const slice = lineQueries.slice(i, i + 4);
      const resSlice = await Promise.all(
        slice.map(async ({ query, linePlatform, isVlm }) => {
          const plat = linePlatform || globalPlatformHint || "";
          const minScore = isVlm ? 0.68 : plat ? 0.68 : 0.72;
          let ed = await findEditionMatch(
            query,
            plat,
            globalEditionHint || undefined,
            globalRegionHint || undefined
          );
          if ((!ed || computeTitleMatchScore(query, ed.title) < minScore) && plat && !linePlatform) {
            ed = await findEditionMatch(
              query,
              "",
              globalEditionHint || undefined,
              globalRegionHint || undefined
            );
          }
          if (ed && computeTitleMatchScore(query, ed.title) >= minScore) {
            const cat = await findCatalogMatch(ed.title, ed.platform);
            return {
              queryUsed: query,
              hadExplicitPlatform: Boolean(linePlatform),
              title: ed.title,
              platform: ed.platform,
              item_type: cat?.item_type ?? ("game" as const),
              edition: ed.edition_label,
              region: ed.region,
              serial_code: ed.serial_code,
              barcode: ed.barcode ?? null,
              cover_url: ed.cover_url || cat?.cover_url || null,
              release_year: ed.release_year ?? cat?.release_year ?? null,
              publisher: ed.publisher || cat?.publisher || null,
              genres: cat?.genres ?? [],
              confidence: Math.min(0.92, computeTitleMatchScore(query, ed.title)),
              matched_via: isVlm ? "WebGPU IA" : "OCR Lombada/Texto",
              wikidata_id: cat?.wikidata_id ?? null,
            };
          }
          let cat = await findCatalogMatch(query, plat);
          if ((!cat || computeTitleMatchScore(query, cat.title) < minScore) && plat && !linePlatform) {
            cat = await findCatalogMatch(query, "");
          }
          if (cat && computeTitleMatchScore(query, cat.title) >= minScore) {
            return {
              queryUsed: query,
              hadExplicitPlatform: Boolean(linePlatform),
              title: cat.title,
              platform: cat.platform,
              item_type: cat.item_type,
              edition: globalEditionHint || "Black Label",
              region: globalRegionHint || "NTSC-U (Região 1)",
              serial_code: null,
              barcode: null,
              cover_url: cat.cover_url,
              release_year: cat.release_year,
              publisher: cat.publisher,
              genres: cat.genres ?? [],
              confidence: Math.min(0.88, computeTitleMatchScore(query, cat.title)),
              matched_via: isVlm ? "WebGPU IA" : "OCR Lombada/Texto",
              wikidata_id: cat.wikidata_id,
            };
          }
          return null;
        })
      );

      for (const hit of resSlice) {
        if (!hit) continue;
        // Se uma estante de lombadas tiver maioria clara em um console, guarda o query para desempate de plataforma abaixo
        rawOcrHits.push(hit);
      }
    }

    // Remove falso positivo de 1 palavra significativa de subtítulo (ex.: "po BROTHERHOOD" virando "Brotherhood United" no PS Vita quando "Assassin's Creed - Brotherhood" já foi lido)
    const filteredOcrHits = rawOcrHits.filter((hit, idx) => {
      const qSig = hit.queryUsed
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4);
      const tWords = hit.title.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (qSig.length === 1 && tWords.length >= 2) {
        const lone = qSig[0];
        const coveredByMulti = rawOcrHits.some((other, oIdx) => {
          if (oIdx === idx) return false;
          const oWords = other.title.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
          return oWords.length >= 2 && oWords.includes(lone);
        });
        if (coveredByMulti) return false;
      }
      return true;
    });

    // Consenso de plataforma em estante (evita "Metal Gear Solid" cair no PS1 ou "Among Thieves" cair no Sly 3 PS2 numa estante de PS3)
    const clipDistinctPlatforms = new Set(
      Array.from(candidateMap.values())
        .filter((c) => c.matched_via.includes("CLIP") && c.confidence >= 0.78)
        .map((c) => c.platform)
    );
    let dominantShelfPlatform: string | null = globalPlatformHint;
    if (!dominantShelfPlatform && clipDistinctPlatforms.size <= 1 && filteredOcrHits.length >= 2) {
      const platCounts = new Map<string, number>();
      for (const h of filteredOcrHits) {
        platCounts.set(h.platform, (platCounts.get(h.platform) ?? 0) + 1);
      }
      const sortedPlats = Array.from(platCounts.entries()).sort((a, b) => b[1] - a[1]);
      const [topPlat, topCnt] = sortedPlats[0] ?? [];
      if (topPlat && topCnt >= 2 && topCnt / filteredOcrHits.length >= 0.5) {
        dominantShelfPlatform = topPlat;
      }
    }

    if (dominantShelfPlatform) {
      await Promise.all(
        filteredOcrHits.map(async (hit) => {
          if (hit.platform === dominantShelfPlatform || hit.hadExplicitPlatform) {
            upsertCandidate(hit);
            return;
          }
          const [edDom, catDom] = await Promise.all([
            findEditionMatch(
              hit.queryUsed,
              dominantShelfPlatform!,
              globalEditionHint || undefined,
              globalRegionHint || undefined
            ),
            findCatalogMatch(hit.queryUsed, dominantShelfPlatform!),
          ]);
          const edScore = edDom ? computeTitleMatchScore(hit.queryUsed, edDom.title) : 0;
          const catScore = catDom ? computeTitleMatchScore(hit.queryUsed, catDom.title) : 0;
          if (edDom && edScore >= 0.65) {
            const cat = await findCatalogMatch(edDom.title, edDom.platform);
            upsertCandidate({
              title: edDom.title,
              platform: edDom.platform,
              item_type: cat?.item_type ?? "game",
              edition: edDom.edition_label,
              region: edDom.region,
              serial_code: edDom.serial_code,
              barcode: edDom.barcode ?? null,
              cover_url: edDom.cover_url || cat?.cover_url || null,
              release_year: edDom.release_year ?? cat?.release_year ?? null,
              publisher: edDom.publisher || cat?.publisher || null,
              genres: cat?.genres ?? [],
              confidence: Math.min(0.92, edScore),
              matched_via: hit.matched_via,
              wikidata_id: cat?.wikidata_id ?? null,
            });
            return;
          }
          if (catDom && catScore >= 0.65) {
            upsertCandidate({
              title: catDom.title,
              platform: catDom.platform,
              item_type: catDom.item_type,
              edition: globalEditionHint || "Black Label",
              region: globalRegionHint || "NTSC-U (Região 1)",
              serial_code: null,
              barcode: null,
              cover_url: catDom.cover_url,
              release_year: catDom.release_year,
              publisher: catDom.publisher,
              genres: catDom.genres ?? [],
              confidence: Math.min(0.88, catScore),
              matched_via: hit.matched_via,
              wikidata_id: catDom.wikidata_id,
            });
            return;
          }
          upsertCandidate(hit);
        })
      );
    } else {
      for (const hit of filteredOcrHits) {
        upsertCandidate(hit);
      }
    }

    const rawSorted = Array.from(candidateMap.values()).sort(
      (a, b) => b.confidence - a.confidence
    );
    // Remove duplicata parcial inferior na mesma plataforma (ex.: "Assassin's Creed" quando "Assassin's Creed - Brotherhood" já está na lista via OCR)
    const items = rawSorted.filter((cand, idx) => {
      if (cand.matched_via !== "OCR Lombada/Texto") return true;
      const cNorm = cand.title.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
      return !rawSorted.some((other, oIdx) => {
        if (oIdx === idx || other.platform !== cand.platform || other.confidence < cand.confidence) return false;
        const oNorm = other.title.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
        return oNorm.length > cNorm.length + 3 && oNorm.startsWith(`${cNorm} `);
      });
    });

    return NextResponse.json({
      items,
      debug: {
        barcodesCount: barcodes.length,
        serialsFound: serials,
        regionsTested: validRegions.length,
        linesTested: Math.min(lineQueries.length, 44),
        globalPlatformHint: dominantShelfPlatform || globalPlatformHint,
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Erro ao identificar vários itens na foto.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
