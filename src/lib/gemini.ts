import type { ItemType } from "./types";

export interface GeminiVisionResult {
  title: string;
  platform: string;
  item_type: ItemType;
  edition: string;
  region: string;
  serial_code: string | null;
  condition: string;
  has_box: boolean;
  has_manual: boolean;
  is_sealed: boolean;
  release_year: number | null;
  publisher: string | null;
  genres: string[];
  notes: string;
  ai_confidence: number;
}

const SYSTEM_PROMPT = `Você é um especialista em catalogação de videogames, jogos em mídia física, cartuchos e acessórios retrô/modernos.
Analise a foto enviada e retorne APENAS um JSON válido (sem markdown, sem comentários) com esta estrutura exata:
{
  "title": "Nome oficial do jogo, console ou acessório",
  "platform": "PS1 | PS2 | PS3 | PS4 | PS5 | Xbox | Xbox 360 | Xbox One | Nintendo Wii | Wii U | GameCube | N64 | SNES | NES | Nintendo Switch | Nintendo DS | Nintendo 3DS | PSP | Mega Drive | Outro",
  "item_type": "game | console | accessory",
  "edition": "Ex: Black Label, Greatest Hits, Platinum Hits, Nintendo Selects, Padrão, Slim, Fat...",
  "region": "Ex: NTSC-U (Região 1), PAL (Região 2), NTSC-J, Livre ou Não legível na foto",
  "serial_code": "Código serial impresso na lombada/capa se legível (ex: BCUS98111, SLUS20062, CUSA00419, HAC-P-AAAAA) ou null",
  "condition": "Descrição curta do estado aparente (caixa, encarte, rótulo ou carcaça)",
  "has_box": true ou false (se o estojo/caixa aparece na foto),
  "has_manual": true ou false (somente true se o manual estiver visível; senão false),
  "is_sealed": true ou false (true somente se a embalagem estiver claramente lacrada em plástico de fábrica; senão false),
  "release_year": ano numérico de lançamento (ex: 2010) ou null se não souber,
  "publisher": "Nome da publicadora/fabricante (ex: Sony, Nintendo, Ubisoft, Bandai) ou null",
  "genres": ["Lista curta de gêneros, ex: Ação, Aventura"],
  "notes": "Detalhes úteis observados na capa/etiqueta ou o que vale conferir em mãos",
  "ai_confidence": número de 0.0 a 1.0 indicando sua confiança na identificação
}
Regras:
- Nunca invente região se não estiver visível (use selos ESRB -> NTSC-U, PEGI -> PAL, CERO -> NTSC-J; se não der para ver, escreva "Não legível na foto").
- Se for um console físico (ex: Nintendo Wii, PS2 Fat, Xbox 360 Slim), use item_type="console".
- Se for controle, cabo, HD externo, memory card ou fonte, use item_type="accessory".`;

export async function identifyMediaWithGemini(
  base64Data: string,
  mimeType: string
): Promise<GeminiVisionResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY não configurada no .env.local."
    );
  }

  const models = [
    "gemini-3.8-flash",
    "gemini-3.5-flash",
    "gemini-3.0-flash",
    "gemini-2.5-flash",
  ];
  let lastError = "Falha desconhecida ao chamar Gemini API";

  // Descobre modelos Flash disponíveis caso a lista fixa retorne 404
  async function discoverFlashModels(): Promise<string[]> {
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey!)}`
      );
      if (!listRes.ok) return [];
      const listData = (await listRes.json()) as {
        models?: { name?: string; supportedGenerationMethods?: string[] }[];
      };
      return (listData.models ?? [])
        .filter(
          (m) =>
            m.name?.includes("flash") &&
            m.supportedGenerationMethods?.includes("generateContent")
        )
        .map((m) => m.name!.replace(/^models\//, ""))
        .reverse();
    } catch {
      return [];
    }
  }

  let attemptedDiscovery = false;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: SYSTEM_PROMPT },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      lastError = `Gemini (${model}) HTTP ${res.status}: ${errText.slice(0, 220)}`;
      if (res.status === 404) {
        if (i === models.length - 1 && !attemptedDiscovery) {
          attemptedDiscovery = true;
          const discovered = await discoverFlashModels();
          for (const d of discovered) {
            if (!models.includes(d)) models.push(d);
          }
        }
        continue;
      }
      throw new Error(lastError);
    }

    const payload = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      lastError = `Resposta vazia do modelo ${model}`;
      continue;
    }

    const cleaned = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    const parsed = JSON.parse(cleaned) as Partial<GeminiVisionResult>;
    const validTypes: ItemType[] = ["game", "console", "accessory"];
    const itemType: ItemType = validTypes.includes(parsed.item_type as ItemType)
      ? (parsed.item_type as ItemType)
      : "game";

    return {
      title: String(parsed.title || "Item não identificado"),
      platform: String(parsed.platform || "Outro"),
      item_type: itemType,
      edition: String(parsed.edition || "Padrão"),
      region: String(parsed.region || "Não legível na foto"),
      serial_code: parsed.serial_code ? String(parsed.serial_code).trim() : null,
      condition: String(parsed.condition || "Bom estado aparente"),
      has_box: Boolean(parsed.has_box ?? true),
      has_manual: Boolean(parsed.has_manual ?? false),
      is_sealed: Boolean(parsed.is_sealed ?? false),
      release_year:
        typeof parsed.release_year === "number" ? parsed.release_year : null,
      publisher: parsed.publisher ? String(parsed.publisher) : null,
      genres: Array.isArray(parsed.genres)
        ? parsed.genres.map((g) => String(g))
        : [],
      notes: String(parsed.notes || ""),
      ai_confidence:
        typeof parsed.ai_confidence === "number"
          ? Math.max(0, Math.min(1, parsed.ai_confidence))
          : 0.75,
    };
  }

  throw new Error(lastError);
}
