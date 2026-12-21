import type { WikidataMatch } from "./types";

interface WikidataSearchItem {
  id: string;
  label?: string;
  description?: string;
}

interface WikidataEntity {
  id: string;
  labels?: Record<string, { value: string }>;
  descriptions?: Record<string, { value: string }>;
  sitelinks?: Record<string, { title: string }>;
  claims?: Record<
    string,
    Array<{
      mainsnak?: {
        datavalue?: {
          value?: unknown;
        };
      };
    }>
  >;
}

const GAME_HINT_REGEX =
  /(video game|jogo eletr[ôo]nico|videogame|expansion|dlc|console|compilation)/i;

const UA_HEADERS = {
  "User-Agent": "GameVaultMVP/1.0 (https://github.com/local/game-vault)",
};

function extractYearFromClaims(entity: WikidataEntity): number | null {
  const pubClaims = entity.claims?.P577;
  if (!pubClaims || pubClaims.length === 0) return null;

  let earliest: number | null = null;
  for (const claim of pubClaims) {
    const val = claim.mainsnak?.datavalue?.value as
      | { time?: string }
      | undefined;
    const time = val?.time;
    if (typeof time === "string") {
      const match = time.match(/[+-]?(\d{4})/);
      if (match) {
        const year = Number(match[1]);
        if (year >= 1970 && year <= 2035) {
          earliest = earliest === null ? year : Math.min(earliest, year);
        }
      }
    }
  }
  return earliest;
}

function isVideoGameEntity(entity: WikidataEntity, description: string): boolean {
  const instanceOf = entity.claims?.P31 ?? [];
  const hasGameP31 = instanceOf.some((c) => {
    const val = c.mainsnak?.datavalue?.value as { id?: string } | undefined;
    return (
      val?.id === "Q7889" ||
      val?.id === "Q7058673" ||
      val?.id === "Q8076" ||
      val?.id === "Q16070115"
    );
  });
  return hasGameP31 || GAME_HINT_REGEX.test(description);
}

async function fetchWikipediaCover(
  wikiTitle: string,
  lang: "en" | "pt" = "en"
): Promise<string | null> {
  try {
    const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      wikiTitle.replace(/ /g, "_")
    )}`;
    const res = await fetch(url, {
      headers: UA_HEADERS,
      signal: AbortSignal.timeout(3500),
      next: { revalidate: 86400 },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      thumbnail?: { source?: string };
      originalimage?: { source?: string };
    };
    return data.thumbnail?.source || data.originalimage?.source || null;
  } catch {
    return null;
  }
}

export async function searchWikidataGame(
  title: string
): Promise<WikidataMatch[]> {
  const query = title.trim();
  if (!query) return [];

  try {
    const searchUrl = new URL("https://www.wikidata.org/w/api.php");
    searchUrl.searchParams.set("action", "wbsearchentities");
    searchUrl.searchParams.set("search", query);
    searchUrl.searchParams.set("language", "en");
    searchUrl.searchParams.set("uselang", "pt");
    searchUrl.searchParams.set("format", "json");
    searchUrl.searchParams.set("limit", "6");

    const searchRes = await fetch(searchUrl.toString(), {
      headers: UA_HEADERS,
      signal: AbortSignal.timeout(4000),
      next: { revalidate: 3600 },
    });
    if (!searchRes.ok) return [];

    const searchData = (await searchRes.json()) as {
      search?: WikidataSearchItem[];
    };
    const candidates = searchData.search ?? [];
    if (candidates.length === 0) return [];

    const ids = candidates.map((c) => c.id).join("|");
    const entityUrl = new URL("https://www.wikidata.org/w/api.php");
    entityUrl.searchParams.set("action", "wbgetentities");
    entityUrl.searchParams.set("ids", ids);
    entityUrl.searchParams.set("props", "labels|descriptions|claims|sitelinks");
    entityUrl.searchParams.set("languages", "pt|en");
    entityUrl.searchParams.set("sitefilter", "enwiki|ptwiki");
    entityUrl.searchParams.set("format", "json");

    const entityRes = await fetch(entityUrl.toString(), {
      headers: UA_HEADERS,
      signal: AbortSignal.timeout(4000),
      next: { revalidate: 3600 },
    });
    if (!entityRes.ok) return [];

    const entityData = (await entityRes.json()) as {
      entities?: Record<string, WikidataEntity>;
    };
    const entities = entityData.entities ?? {};

    const filtered: Array<{
      entity: WikidataEntity;
      label: string;
      description: string;
      enTitle?: string;
      ptTitle?: string;
    }> = [];

    for (const c of candidates) {
      const entity = entities[c.id];
      if (!entity) continue;

      const label =
        entity.labels?.en?.value ||
        entity.labels?.pt?.value ||
        c.label ||
        query;
      const description =
        entity.descriptions?.pt?.value ||
        entity.descriptions?.en?.value ||
        c.description ||
        "";

      if (!isVideoGameEntity(entity, description)) continue;

      filtered.push({
        entity,
        label,
        description,
        enTitle: entity.sitelinks?.enwiki?.title,
        ptTitle: entity.sitelinks?.ptwiki?.title,
      });
    }

    const top = filtered.slice(0, 4);

    // Busca as capas oficiais em paralelo via Wikipedia REST summary
    const matches = await Promise.all(
      top.map(async (item): Promise<WikidataMatch> => {
        let coverUrl: string | null = null;
        if (item.enTitle) {
          coverUrl = await fetchWikipediaCover(item.enTitle, "en");
        }
        if (!coverUrl && item.ptTitle) {
          coverUrl = await fetchWikipediaCover(item.ptTitle, "pt");
        }
        return {
          wikidata_id: item.entity.id,
          title: item.label,
          description: item.description,
          release_year: extractYearFromClaims(item.entity),
          cover_url: coverUrl,
          url: `https://www.wikidata.org/wiki/${item.entity.id}`,
        };
      })
    );

    return matches;
  } catch (err) {
    console.error("Wikidata lookup error:", err);
    return [];
  }
}
