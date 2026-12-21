"""Seeder completo da biblioteca física de PlayStation 3 para o Game Vault.

Fontes utilizadas:
1. GameTDB ps3tdb.xml (lançamentos em disco Blu-ray físico B*, seriais, regiões, gêneros, anos e capas)
2. Wikipedia (listas oficiais de PS3 Greatest Hits, Platinum, Essentials e Favoritos Brasil)
3. Lista verificada dos 14 lançamentos Blue Label (lombada azul 2014 NTSC-U)
"""

from __future__ import annotations

import io
import json
import re
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from pathlib import Path

ENV_PATH = Path(__file__).resolve().parent.parent / ".env.local"
UA_HEADERS = {"User-Agent": "GameVaultSeeder/1.0 (https://github.com/local/game-vault)"}

BLUE_LABEL_TITLES = [
    "The Amazing Spider-Man 2",
    "Deception IV: Blood Ties",
    "Drakengard 3",
    "Dynasty Warriors 8: Xtreme Legends",
    "Everybody Dance 3",
    "God of War Collection",
    "Lego The Hobbit",
    "MLB 14: The Show",
    "Mugen Souls Z",
    "Murdered: Soul Suspect",
    "NBA 2K14",
    "Rambo: The Video Game",
    "Sports Pack Vol. 1",
    "Watch Dogs",
]

REGION_MAP = {
    "NTSC-U": "NTSC-U (Região 1)",
    "PAL": "PAL (Região 2)",
    "NTSC-J": "NTSC-J (Região 3)",
    "NTSC-A": "NTSC-A (Ásia)",
    "NTSC-K": "NTSC-K (Coreia)",
    "UNK": "Região Livre / Outra",
}

COVER_LANG_MAP = {
    "NTSC-U": "US",
    "PAL": "EN",
    "NTSC-J": "JA",
    "NTSC-A": "EN",
    "NTSC-K": "EN",
    "UNK": "EN",
}


def load_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        values[k.strip()] = v.strip()
    return values


def normalize_key(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text)
    ascii_only = "".join(c for c in nfkd if not unicodedata.combining(c))
    cleaned = re.sub(r"[^a-z0-9]+", " ", ascii_only.lower()).strip()
    return cleaned


def clean_title(raw: str) -> str:
    # Remove sufixos regionais entre parênteses tipo "(USA) (EN,FR)"
    cleaned = re.sub(r"\s*\([^)]*\)", "", raw).strip()
    return re.sub(r"\s+", " ", cleaned)


def detect_edition_from_name(name: str, rom_name: str) -> str:
    text = f"{name} {rom_name}".lower()
    if "the best" in text:
        return "PlayStation 3 The Best"
    if "greatest hits" in text:
        return "Greatest Hits"
    if "essentials" in text:
        return "Essentials"
    if "favoritos" in text:
        return "Favoritos"
    if "game of the year" in text or "goty" in text:
        return "Game of the Year (GOTY)"
    if "collector" in text:
        return "Collector's Edition"
    if "limited" in text:
        return "Limited Edition"
    if "complete" in text:
        return "Complete Edition"
    if "special" in text:
        return "Special Edition"
    if "director" in text:
        return "Director's Cut"
    return "Black Label"


def fetch_wiki_section_titles(page: str, section_regex: str, occurrence: int = 0) -> list[str]:
    url = (
        f"https://en.wikipedia.org/w/api.php?action=parse&page={urllib.parse.quote(page)}"
        f"&redirects=1&prop=wikitext&format=json"
    )
    req = urllib.request.Request(url, headers=UA_HEADERS)
    data = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
    wikitext: str = data["parse"]["wikitext"]["*"]

    matches = list(re.finditer(section_regex, wikitext))
    if len(matches) <= occurrence:
        return []

    start = matches[occurrence].end()
    # Corta na próxima seção de mesmo ou menor nível
    next_heading = re.search(r"\n==+[^=]", wikitext[start:])
    section_body = wikitext[start : start + next_heading.start()] if next_heading else wikitext[start:]

    titles: list[str] = []
    for line in section_body.splitlines():
        line = line.strip()
        if not line.startswith("*"):
            continue
        # Remove referências <ref>...</ref> e comentários HTML
        line = re.sub(r"<ref[^>]*>.*?</ref>", "", line)
        line = re.sub(r"<ref[^/]*/>", "", line)
        line = re.sub(r"<!--.*?-->", "", line)

        # Extrai texto visível do wikilink [[Target|Display]] ou [[Title]]
        link_match = re.search(r"\[\[([^\]]+)\]\]", line)
        if link_match:
            inner = link_match.group(1)
            display = inner.split("|")[-1].strip()
        else:
            display = re.sub(r"^\*+\s*", "", line).replace("''", "").strip()

        # Remove notas extras após hífen longo ou parênteses de região
        display = re.sub(r"\s*\((Europe Only|North America|PAL|PS3)[^)]*\)", "", display, flags=re.I)
        display = re.sub(r"\s*[–-]\s*(Game of the Year|GOTY|Complete|Ultimate).*$", "", display, flags=re.I)
        display = display.replace("''", "").strip(" ;,.")
        if display and len(display) >= 2:
            titles.append(display)

    # Preserva ordem sem duplicar
    seen: set[str] = set()
    unique: list[str] = []
    for t in titles:
        k = normalize_key(t)
        if k and k not in seen:
            seen.add(k)
            unique.append(t)
    return unique


def supabase_request(
    base_url: str,
    secret_key: str,
    method: str,
    path: str,
    body: object | None = None,
    extra_headers: dict[str, str] | None = None,
) -> object:
    headers = {
        "apikey": secret_key,
        "Authorization": f"Bearer {secret_key}",
        "Content-Type": "application/json",
    }
    if extra_headers:
        headers.update(extra_headers)
    payload = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(f"{base_url}/rest/v1/{path}", data=payload, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Supabase {method} {path} HTTP {e.code}: {err_body}") from e


def fetch_existing_ps3_catalog(base_url: str, secret_key: str) -> dict[str, dict]:
    by_norm: dict[str, dict] = {}
    offset = 0
    limit = 1000
    while True:
        rows = supabase_request(
            base_url,
            secret_key,
            "GET",
            f"games_catalog?select=id,title,platform,cover_url,release_year,publisher&platform=eq.PS3&limit={limit}&offset={offset}",
        )
        if not rows:
            break
        for row in rows:
            by_norm[normalize_key(row["title"])] = row
        if len(rows) < limit:
            break
        offset += limit
    return by_norm


def chunked(items: list, size: int):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def main() -> None:
    env = load_env(ENV_PATH)
    base_url = env["SUPABASE_URL"].rstrip("/")
    secret_key = env["SUPABASE_SECRET_KEY"]

    print("1/4 Baixando ps3tdb.zip do GameTDB...")
    req = urllib.request.Request("https://www.gametdb.com/ps3tdb.zip", headers=UA_HEADERS)
    zip_bytes = urllib.request.urlopen(req, timeout=30).read()
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        xml_bytes = zf.read("ps3tdb.xml")
    root = ET.fromstring(xml_bytes)

    physical_games = [
        g for g in root.findall("game") if (g.findtext("id") or "").startswith("B")
    ]
    print(f"    Encontrados {len(physical_games)} lancamentos fisicos em Blu-ray (B*).")

    # Constrói entradas canônicas + edições do GameTDB
    catalog_by_norm: dict[str, dict] = {}
    editions_raw: list[dict] = []

    region_priority = {"NTSC-U": 1, "PAL": 2, "NTSC-A": 3, "NTSC-J": 4, "NTSC-K": 5, "UNK": 6}

    for g in physical_games:
        serial = (g.findtext("id") or "").strip()
        raw_region = (g.findtext("region") or "UNK").strip()
        region_label = REGION_MAP.get(raw_region, raw_region)
        cover_lang = COVER_LANG_MAP.get(raw_region, "EN")
        cover_url = f"https://art.gametdb.com/ps3/cover/{cover_lang}/{serial}.jpg"

        en_title = g.findtext("locale[@lang='EN']/title")
        any_title = g.findtext("locale/title")
        raw_name = g.attrib.get("name", "")
        title = clean_title(en_title or any_title or raw_name)
        if not title:
            continue

        rom_el = g.find("rom")
        rom_name = rom_el.attrib.get("name", "") if rom_el is not None else ""
        edition_label = detect_edition_from_name(raw_name, rom_name)

        date_el = g.find("date")
        year: int | None = None
        if date_el is not None and date_el.attrib.get("year"):
            try:
                y = int(date_el.attrib["year"])
                if 2005 <= y <= 2022:
                    year = y
            except ValueError:
                pass

        publisher = (g.findtext("publisher") or "").strip() or None
        developer = (g.findtext("developer") or "").strip() or None
        languages = (g.findtext("languages") or "").strip() or None
        genre_raw = (g.findtext("genre") or "").strip()
        genres = [s.strip().title() for s in genre_raw.split(",") if s.strip()]

        norm = normalize_key(title)
        if not norm:
            continue

        prio = region_priority.get(raw_region, 9)
        existing_cat = catalog_by_norm.get(norm)
        if existing_cat is None or prio < existing_cat["_prio"]:
            catalog_by_norm[norm] = {
                "_prio": prio,
                "title": title,
                "platform": "PS3",
                "item_type": "game",
                "cover_url": cover_url,
                "release_year": year,
                "genres": genres,
                "publisher": publisher,
                "verified_scans": 1,
            }

        editions_raw.append(
            {
                "_norm": norm,
                "serial_code": serial,
                "title": title,
                "platform": "PS3",
                "region": region_label,
                "edition_label": edition_label,
                "cover_url": cover_url,
                "release_year": year,
                "publisher": publisher,
                "developer": developer,
                "languages": languages,
                "source": "gametdb",
            }
        )

    print("2/4 Buscando listas oficiais da Wikipedia (Greatest Hits, Platinum, Essentials, Favoritos)...")
    gh_titles = fetch_wiki_section_titles("PlayStation_Hits", r"===PlayStation 3===", 0)
    plat_titles = fetch_wiki_section_titles("Essentials_(PlayStation)", r"===PlayStation 3 titles===", 0)
    ess_titles = fetch_wiki_section_titles("Essentials_(PlayStation)", r"===PlayStation 3 titles===", 1)
    fav_titles = fetch_wiki_section_titles("Favoritos", r"==PlayStation 3 titles==", 0)
    print(
        f"    Greatest Hits: {len(gh_titles)} | Platinum: {len(plat_titles)} | "
        f"Essentials: {len(ess_titles)} | Favoritos: {len(fav_titles)} | Blue Label: {len(BLUE_LABEL_TITLES)}"
    )

    # Indexa melhor serial por título/região para herdar capa/ano/publisher nas variações
    best_by_norm_region: dict[tuple[str, str], dict] = {}
    best_by_norm_any: dict[str, dict] = {}
    for ed in editions_raw:
        best_by_norm_any.setdefault(ed["_norm"], ed)
        best_by_norm_region.setdefault((ed["_norm"], ed["region"]), ed)

    def add_label_variants(titles: list[str], edition_label: str, target_region: str, fallback_region: str, source_tag: str):
        for t in titles:
            norm = normalize_key(t)
            if not norm:
                continue
            ref = (
                best_by_norm_region.get((norm, target_region))
                or best_by_norm_region.get((norm, fallback_region))
                or best_by_norm_any.get(norm)
            )
            canonical_title = ref["title"] if ref else t
            if norm not in catalog_by_norm:
                catalog_by_norm[norm] = {
                    "_prio": 8,
                    "title": canonical_title,
                    "platform": "PS3",
                    "item_type": "game",
                    "cover_url": ref["cover_url"] if ref else None,
                    "release_year": ref["release_year"] if ref else None,
                    "genres": [],
                    "publisher": ref["publisher"] if ref else None,
                    "verified_scans": 1,
                }
            editions_raw.append(
                {
                    "_norm": norm,
                    "serial_code": ref["serial_code"] if ref else None,
                    "title": canonical_title,
                    "platform": "PS3",
                    "region": target_region,
                    "edition_label": edition_label,
                    "cover_url": ref["cover_url"] if ref else None,
                    "release_year": ref["release_year"] if ref else None,
                    "publisher": ref["publisher"] if ref else None,
                    "developer": ref["developer"] if ref else None,
                    "languages": ref["languages"] if ref else None,
                    "source": source_tag,
                }
            )

    add_label_variants(gh_titles, "Greatest Hits", "NTSC-U (Região 1)", "NTSC-U (Região 1)", "wikipedia-gh")
    add_label_variants(plat_titles, "Platinum", "PAL (Região 2)", "PAL (Região 2)", "wikipedia-platinum")
    add_label_variants(ess_titles, "Essentials", "PAL (Região 2)", "PAL (Região 2)", "wikipedia-essentials")
    add_label_variants(fav_titles, "Favoritos", "Brasil / América Latina", "NTSC-U (Região 1)", "wikipedia-favoritos")
    add_label_variants(BLUE_LABEL_TITLES, "Blue Label", "NTSC-U (Região 1)", "NTSC-U (Região 1)", "verified-blue-label")

    print("3/4 Sincronizando games_catalog no Supabase...")
    existing_catalog = fetch_existing_ps3_catalog(base_url, secret_key)
    to_insert_catalog = [
        {k: v for k, v in row.items() if k != "_prio"}
        for norm, row in catalog_by_norm.items()
        if norm not in existing_catalog
    ]
    print(f"    Titulos PS3 novos a inserir em games_catalog: {len(to_insert_catalog)} (ja existentes: {len(existing_catalog)})")

    for batch in chunked(to_insert_catalog, 250):
        try:
            supabase_request(
                base_url,
                secret_key,
                "POST",
                "games_catalog",
                batch,
                {"Prefer": "resolution=ignore-duplicates,return=minimal"},
            )
        except RuntimeError:
            # Caso algum título tenha conflito sutil de collation/trim, insere um a um com ignore
            for single in batch:
                try:
                    supabase_request(
                        base_url,
                        secret_key,
                        "POST",
                        "games_catalog",
                        [single],
                        {"Prefer": "resolution=ignore-duplicates,return=minimal"},
                    )
                except RuntimeError:
                    pass

    all_catalog = fetch_existing_ps3_catalog(base_url, secret_key)
    print(f"    Total confirmado em games_catalog (PS3): {len(all_catalog)}")

    print("4/4 Sincronizando game_editions (todas as edicoes e regioes) no Supabase...")
    dedup_editions: list[dict] = []
    seen_keys: set[tuple[str, str, str, str]] = set()
    for ed in editions_raw:
        key = (
            normalize_key(ed["title"]),
            ed["region"].lower(),
            ed["edition_label"].lower(),
            (ed["serial_code"] or "").lower(),
        )
        if key in seen_keys:
            continue
        seen_keys.add(key)
        cat_row = all_catalog.get(ed["_norm"])
        row = {k: v for k, v in ed.items() if k != "_norm"}
        row["catalog_id"] = cat_row["id"] if cat_row else None
        dedup_editions.append(row)

    print(f"    Inserindo {len(dedup_editions)} variacoes/edicoes em lotes...")
    inserted_batches = 0
    for batch in chunked(dedup_editions, 300):
        try:
            supabase_request(
                base_url,
                secret_key,
                "POST",
                "game_editions",
                batch,
                {"Prefer": "resolution=ignore-duplicates,return=minimal"},
            )
        except RuntimeError:
            for single in batch:
                try:
                    supabase_request(
                        base_url,
                        secret_key,
                        "POST",
                        "game_editions",
                        [single],
                        {"Prefer": "resolution=ignore-duplicates,return=minimal"},
                    )
                except RuntimeError:
                    pass
        inserted_batches += 1
        if inserted_batches % 5 == 0:
            print(f"      Lote {inserted_batches} concluido...")

    ed_counts = Counter(e["edition_label"] for e in dedup_editions)
    reg_counts = Counter(e["region"] for e in dedup_editions)
    print("\n=== RESUMO FINAL ===")
    print("Jogos unicos PS3 (games_catalog):", len(all_catalog))
    print("Total de variacoes/edicoes (game_editions):", len(dedup_editions))
    print("Por Edicao:", dict(ed_counts))
    print("Por Regiao:", dict(reg_counts))


if __name__ == "__main__":
    main()
