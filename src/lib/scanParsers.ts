export interface ParsedScanHints {
  titleCandidates: string[];
  serialCode: string | null;
  platform: string | null;
  edition: string | null;
  region: string | null;
}

const SERIAL_PATTERNS: RegExp[] = [
  /\b(B[LC][AEJU][SC][\s\-]?\d{5})\b/gi, // PS3: BCUS98111, BCUS 98164, BLUS\n30418
  /\b(S[CL][AEJU][SM][\s\-]?\d{5})\b/gi, // PS1/PS2: SLUS20062, SCES50967
  /\b(CUSA[\s\-]?\d{5}|PPSA[\s\-]?\d{5})\b/gi, // PS4 / PS5
  /\b(PCSA[\s\-]?\d{5}|PCSE[\s\-]?\d{5}|PCSB[\s\-]?\d{5}|PCSG[\s\-]?\d{5})\b/gi, // PS Vita
  /\b(UL[AEJU][SM][\s\-]?\d{5}|UC[AEJU][SM][\s\-]?\d{5})\b/gi, // PSP
  /\b(HAC[\s\-]?[A-Z0-9][\s\-]?[A-Z0-9]{4})\b/gi, // Switch
  /\b(CTR[\s\-]?[A-Z0-9][\s\-]?[A-Z0-9]{4})\b/gi, // 3DS
  /\b(NTR[\s\-]?[A-Z0-9]{4})\b/gi, // DS
  /\b(RVL[\s\-]?[A-Z0-9]{4})\b/gi, // Wii
  /\b(WUP[\s\-]?[A-Z0-9][\s\-]?[A-Z0-9]{4})\b/gi, // Wii U
  /\b(DOL[\s\-]?[A-Z0-9]{4})\b/gi, // GameCube
  /\b(NUS[\s\-]?[A-Z0-9]{4})\b/gi, // N64
  /\b(SNS[\s\-]?[A-Z0-9]{4})\b/gi, // SNES
];

const PLATFORM_RULES: Array<{ pattern: RegExp; platform: string }> = [
  { pattern: /\b(playstation\s*5|ps5)\b/i, platform: "PS5" },
  { pattern: /\b(playstation\s*4|ps4)\b/i, platform: "PS4" },
  { pattern: /\b(playstation\s*3|ps3)\b/i, platform: "PS3" },
  { pattern: /\b(playstation\s*2|ps2)\b/i, platform: "PS2" },
  { pattern: /\b(playstation\s*vita|ps\s*vita|psvita)\b/i, platform: "PS Vita" },
  { pattern: /\b(playstation\s*portable|psp)\b/i, platform: "PSP" },
  { pattern: /\b(playstation\s*1|ps1|psx)\b/i, platform: "PS1" },
  { pattern: /\b(xbox\s*one|xboxone)\b/i, platform: "Xbox One" },
  { pattern: /\b(xbox\s*360|x360)\b/i, platform: "Xbox 360" },
  { pattern: /\b(xbox)\b/i, platform: "Xbox" },
  { pattern: /\b(nintendo\s*switch|switch)\b/i, platform: "Nintendo Switch" },
  { pattern: /\b(wii\s*u|wiiu)\b/i, platform: "Wii U" },
  { pattern: /\b(nintendo\s*wii|wii)\b/i, platform: "Nintendo Wii" },
  { pattern: /\b(gamecube|game\s*cube)\b/i, platform: "GameCube" },
  { pattern: /\b(nintendo\s*3ds|3ds)\b/i, platform: "Nintendo 3DS" },
  { pattern: /\b(nintendo\s*ds|nds)\b/i, platform: "Nintendo DS" },
  { pattern: /\b(nintendo\s*64|n64)\b/i, platform: "N64" },
  { pattern: /\b(super\s*nintendo|super\s*famicom|snes)\b/i, platform: "SNES" },
  { pattern: /\b(nintendo\s*entertainment\s*system|famicom|nes)\b/i, platform: "NES" },
  { pattern: /\b(mega\s*drive|sega\s*genesis|genesis)\b/i, platform: "Mega Drive" },
];

const EDITION_RULES: Array<{ pattern: RegExp; edition: string }> = [
  { pattern: /\b(greatest\s*hits)\b/i, edition: "Greatest Hits" },
  { pattern: /\b(favoritos)\b/i, edition: "Favoritos" },
  { pattern: /\b(platinum\s*hits)\b/i, edition: "Platinum Hits" },
  { pattern: /\b(essentials)\b/i, edition: "Essentials" },
  { pattern: /\b(nintendo\s*selects)\b/i, edition: "Nintendo Selects" },
  { pattern: /\b(player'?s\s*choice)\b/i, edition: "Player's Choice" },
  { pattern: /\b(platinum)\b/i, edition: "Platinum" },
  { pattern: /\b(game\s*of\s*the\s*year|goty)\b/i, edition: "Game of the Year" },
  { pattern: /\b(collector'?s\s*edition|limited\s*edition)\b/i, edition: "Collector's Edition" },
  { pattern: /\b(the\s*best|playstation\s*the\s*best)\b/i, edition: "The Best" },
  { pattern: /\b(playstation\s*hits)\b/i, edition: "PlayStation Hits" },
];

const NOISE_PHRASES = [
  "playstation vita",
  "ps vita",
  "psvita",
  "playstation portable",
  "psp",
  "playstation 5",
  "playstation 4",
  "playstation 3",
  "playstation 2",
  "playstation 1",
  "only on playstation",
  "playstation network",
  "playstation",
  "nintendo gamecube",
  "gamecube",
  "nintendo switch",
  "nintendo 3ds",
  "nintendo ds",
  "nintendo 64",
  "super nintendo",
  "nintendo wii",
  "wii u",
  "wii",
  "nintendo",
  "xbox one",
  "xbox 360",
  "xbox",
  "mega drive",
  "sega genesis",
  "only for",
  "only on",
  "blu-ray",
  "dolby",
  "esrb",
  "pegi",
  "cero",
  "everyone",
  "mature",
  "teen",
  "rated",
  "rating pending",
  "all rights reserved",
  "greatest hits",
  "favoritos",
  "platinum hits",
  "playstation hits",
  "dualshock",
  "vibration",
  "online interactions",
  "www.",
  "http",
];

export function extractSerialCode(text: string): string | null {
  for (const rx of SERIAL_PATTERNS) {
    rx.lastIndex = 0;
    const match = rx.exec(text);
    if (match?.[1]) {
      return match[1].toUpperCase().replace(/[^A-Z0-9]/g, "");
    }
  }
  return null;
}

export function extractAllSerialCodes(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const rx of SERIAL_PATTERNS) {
    rx.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      if (m[1]) {
        const clean = m[1].toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (!seen.has(clean)) {
          seen.add(clean);
          found.push(clean);
        }
      }
    }
  }
  return found;
}

export function detectPlatformHint(text: string): string | null {
  for (const rule of PLATFORM_RULES) {
    if (rule.pattern.test(text)) return rule.platform;
  }
  // Pistas parciais de códigos seriais de lombadas reais (ex.: "BCUS", "BLUS", "SLUS", "CUSA")
  if (/\b(?:bcus|blus|bces|bles|bljm|bcjs|bcas|blas)\b/i.test(text)) return "PS3";
  if (/\b(?:slus|scus|sles|sces|slpm|slps)\b/i.test(text)) return "PS2";
  if (/\bcusa\b/i.test(text)) return "PS4";
  if (/\bppsa\b/i.test(text)) return "PS5";
  if (/\bhac-[a-z0-9]/i.test(text)) return "Nintendo Switch";
  return null;
}

export function detectEditionHint(text: string): string | null {
  for (const rule of EDITION_RULES) {
    if (rule.pattern.test(text)) return rule.edition;
  }
  return null;
}

export function detectRegionHint(text: string, serial?: string | null): string | null {
  if (/\b(esrb|content\s*rated\s*by|mature\s*17|teen|everyone\s*10)\b/i.test(text)) {
    return "NTSC-U (Região 1)";
  }
  if (/\b(pegi|usk|bbfc)\b/i.test(text)) {
    return "PAL (Região 2)";
  }
  if (/\b(cero)\b/i.test(text)) {
    return "NTSC-J (Região 3)";
  }
  if (serial) {
    if (/^[BSU]L[UA]S|^[BSU]C[UA]S|^CUSA|^PPSA/i.test(serial)) {
      if (serial.startsWith("BCUS") || serial.startsWith("BLUS") || serial.startsWith("SLUS") || serial.startsWith("SCUS")) {
        return "NTSC-U (Região 1)";
      }
      if (serial.startsWith("BCES") || serial.startsWith("BLES") || serial.startsWith("SCES") || serial.startsWith("SLES")) {
        return "PAL (Região 2)";
      }
      if (serial.startsWith("BCJS") || serial.startsWith("BLJM") || serial.startsWith("BLJS") || serial.startsWith("SLPM") || serial.startsWith("SLPS")) {
        return "NTSC-J (Região 3)";
      }
    }
  }
  return null;
}

export function parseOcrAndVisionText(
  ocrText?: string | null,
  vlmText?: string | null
): ParsedScanHints {
  const combined = [vlmText ?? "", ocrText ?? ""].join("\n").trim();
  const serialCode = extractSerialCode(combined);
  const platform = detectPlatformHint(combined);
  const edition = detectEditionHint(combined);
  const region = detectRegionHint(combined, serialCode);

  const candidates: string[] = [];
  const seen = new Set<string>();

const NON_NOISE_SHORT_STARTS = new Set([
  "in", "on", "of", "to", "go", "my", "no", "vs", "so", "or", "if", "is", "it", "up", "do", "dj",
  "mr", "ms", "dr", "el", "la", "le", "de", "du", "il", "et", "re", "x2",
]);

  const pushCandidate = (raw: string, fromVlm = false) => {
    const cleaned = raw
      .replace(/[|•©®™£€¥§°*_~`^—"'“”‘’]+/g, " ")
      // Remove ruído de borda típico de logos PS3 / Xbox / região à esquerda (ex: "—l3 ", "= =r. ", "LL PS ", "3 ")
      .replace(/^\s*(?:[%@#*\[\](){}.,:=\\/-]+|(?:ps|p[s3]|l[3b]|mpm|roe|[a-z])\.?(?=\s+[A-Za-z]{3,})|\d(?=\s+[A-Za-z]{3,}))\s+/gi, "")
      .replace(/^\s*(?:[%@#*\[\](){}.,:=\\/-]+|(?:ps\d?|l3|r\.|ll|ee|me+)\s+)+/gi, "")
      // Remove sufixos quebrados de serial/globo à direita (ex: "[Ei i", "(3%", "WE\"", "CLE")
      .replace(/\s*[\[\]({][^a-zA-Z]*.*$/g, "")
      .replace(/\s+(?:[0-9a-z@#*%\[\]"]{1,3})\s*$/g, (m) =>
        /^\s+(?:[1-9]|II|III|IV|VI|HD|f|x|z)$/i.test(m) ? m : ""
      )
      .replace(/^\s*[.,:;!?)(\[\]-]+|[.,:;!?(\[\]-]+\s*$/g, "")
      .replace(/\s+/g, " ")
      .trim();

    const tryPush = (text: string) => {
      const minLen = fromVlm ? 3 : 5;
      if (text.length < minLen || text.length > 72) return;
      if (/^\d+$/.test(text)) return;
      const lower = text.toLowerCase();
      if (NOISE_PHRASES.some((n) => lower === n || (lower.includes(n) && lower.length <= n.length + 5))) {
        return;
      }
      const alphaLetters = (text.match(/[a-zA-Z]/g) ?? []).length;
      if (alphaLetters < (fromVlm ? 2 : 4)) return;
      if (!fromVlm && text.length < 7 && /\b[a-zA-Z]\b/.test(text)) return;
      if (seen.has(lower)) return;
      seen.add(lower);
      candidates.push(text);
    };

    tryPush(cleaned);
    // Se começar com 2 letras soltas de arte/logo de lombada (ex: "BE DARK SOULS"), também inclui sem o prefixo
    const prefixTrim = cleaned.match(/^([A-Za-z0-9]{1,2})\s+(.{5,})$/);
    if (prefixTrim && !NON_NOISE_SHORT_STARTS.has(prefixTrim[1].toLowerCase())) {
      tryPush(prefixTrim[2].trim());
    }
  };

  if (vlmText?.trim()) {
    for (const line of vlmText.split(/[\r\n;]+/)) {
      pushCandidate(line, true);
    }
  }

  if (ocrText?.trim()) {
    const lines = ocrText
      .split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 3);

    // Prioriza linhas individuais nítidas primeiro e depois pares adjacentes curtos
    const orderedLines = [...lines].sort((a, b) => b.length - a.length);
    for (const single of orderedLines) {
      pushCandidate(single, false);
    }
    for (let i = 0; i < lines.length; i++) {
      if (i + 1 < lines.length && lines[i].length <= 24 && lines[i + 1].length <= 18) {
        pushCandidate(`${lines[i]} ${lines[i + 1]}`, false);
      }
    }
  }

  return {
    titleCandidates: candidates.slice(0, 28),
    serialCode,
    platform,
    edition,
    region,
  };
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP_WORDS = new Set(["the", "and", "for", "with", "des", "dos", "das"]);

function bigramSet(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const compact = s.replace(/\s+/g, "");
  for (let i = 0; i < compact.length - 1; i++) {
    const bg = compact.slice(i, i + 2);
    m.set(bg, (m.get(bg) ?? 0) + 1);
  }
  return m;
}

/**
 * Calcula similaridade rigorosa (0..1) entre um texto consultado e um título do catálogo,
 * penalizando sequências diferentes (ex.: "Breath of the Wild" vs "Tears of the Kingdom")
 * e ruído curto de OCR (ex.: "owup" vs "Grow Up").
 */
export function computeTitleMatchScore(query: string, candidate: string): number {
  const a = normalizeForMatch(query);
  const b = normalizeForMatch(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  // Prefixos/subtítulos oficiais multi-palavra (ex.: "Heavy Rain" -> "Heavy Rain - Crime Scene", "Tales of Graces" -> "Tales of Graces f")
  if (a.length >= 6 && a.includes(" ") && b.startsWith(`${a} `)) {
    return 0.88;
  }

  const bgA = bigramSet(a);
  const bgB = bigramSet(b);
  let inter = 0;
  let totalA = 0;
  let totalB = 0;
  for (const v of bgA.values()) totalA += v;
  for (const v of bgB.values()) totalB += v;
  for (const [k, v] of bgA.entries()) {
    const vb = bgB.get(k);
    if (vb) inter += Math.min(v, vb);
  }
  const dice = totalA + totalB > 0 ? (2 * inter) / (totalA + totalB) : 0;

  const wordsA = a.split(" ").filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  const wordsB = b.split(" ").filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  if (wordsA.length === 0 || wordsB.length === 0) return dice;
  // Logo estilizado sem espaços no OCR (ex.: "RESONANCERIFATE" -> "Resonance of Fate")
  if (wordsA.length === 1 && a.length >= 10 && wordsB.length >= 2) {
    return dice;
  }

  const setB = new Set(wordsB);
  const setA = new Set(wordsA);
  const hitA = wordsA.filter((w) => setB.has(w)).length / wordsA.length;
  const hitB = wordsB.filter((w) => setA.has(w)).length / wordsB.length;
  const wordScore = (hitA + hitB) / 2;

  return dice * 0.55 + wordScore * 0.45;
}
