"""Seeder multiplataforma de mídia física para o Kase (Supabase).

Popula games_catalog e game_editions para todas as plataformas suportadas:
- DATs oficiais Redump / No-Intro (libretro-database) + capas verificadas (libretro-thumbnails)
- Xbox 360 enriquecido com xenia-manager/x360db
- Listas físicas da Wikipedia para PS4, PS5, Xbox One, Wii U (dagger) e Switch (sem digital-only)
- Edições econômicas oficiais da Wikipedia (Greatest Hits, PlayStation Hits, Platinum,
  Essentials, Player's Choice, Nintendo Selects, Xbox Platinum Hits, Classics, Platinum Collection)
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

ENV_PATH = Path(__file__).resolve().parent.parent / ".env.local"
UA_HEADERS = {"User-Agent": "KaseMultiSeeder/1.0 (https://github.com/local/game-vault)"}

SKIP_DUMP_PATTERNS = re.compile(
    r"\((?:Beta|Proto|Demo|Sample|Taikenban|Kiosk|Pirate|Unl|Aftermarket|Homebrew|"
    r"Promo|BIOS|Bonus|DLC|eShop|Switch Online|Virtual Console|Test|Diagnostic|"
    r"Competition Cart|Not for Resale|Preview|Trial)\b",
    re.I,
)

CLEAN_SUFFIX_PATTERN = re.compile(
    r"\s*\((?:Disc \d+[^)]*|Rev [^)]*|v\d[^)]*|Alt[^)]*|En[^)]*|Ja[^)]*|"
    r"Fr[^)]*|De[^)]*|Es[^)]*|It[^)]*|Pt[^)]*|Nl[^)]*|Sv[^)]*|No[^)]*|"
    r"Da[^)]*|Fi[^)]*|Ko[^)]*|Zh[^)]*|Pl[^)]*|Ru[^)]*|Rerelease|SGB Enhanced|"
    r"NP|EDC|1S|2S|3S|M\d|Made in [^)]*)\)",
    re.I,
)

REGION_PARENS_PATTERN = re.compile(
    r"\((USA|Europe|Japan|World|Australia|Brazil|Asia|Korea|Taiwan|China|Hong Kong|"
    r"UK|Germany|France|Spain|Italy|Canada|USA,\s*Europe|USA,\s*Canada|Japan,\s*USA|"
    r"Europe,\s*Australia|Japan,\s*Asia)[^)]*\)",
    re.I,
)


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
    return re.sub(r"[^a-z0-9]+", " ", ascii_only.lower()).strip()


def http_get_text(url: str, timeout: int = 30) -> str:
    req = urllib.request.Request(url, headers=UA_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def http_get_json(url: str, timeout: int = 30) -> object:
    return json.loads(http_get_text(url, timeout=timeout))


def map_region(raw_region: str, full_name: str = "") -> str:
    text = f"{raw_region} {full_name}".lower()
    if "brazil" in text or "brasil" in text:
        return "Brasil / América Latina"
    if "usa" in text or "canada" in text or "ntsc-u" in text:
        return "NTSC-U (Região 1)"
    if any(r in text for r in ("europe", "australia", "uk", "germany", "france", "spain", "italy", "pal")):
        return "PAL (Região 2)"
    if "japan" in text or "ntsc-j" in text:
        return "NTSC-J (Região 3)"
    if any(r in text for r in ("asia", "taiwan", "china", "hong kong")):
        return "NTSC-A (Ásia)"
    if "korea" in text:
        return "NTSC-K (Coreia)"
    if "world" in text:
        return "Região Livre / Outra"
    return "Região Livre / Outra"


def detect_edition_from_rom(name: str, default_label: str = "Black Label") -> str:
    low = name.lower()
    if "greatest hits" in low:
        return "Greatest Hits"
    if "platinum hits" in low:
        return "Platinum Hits"
    if "platinum" in low:
        return "Platinum"
    if "essentials" in low:
        return "Essentials"
    if "player's choice" in low or "players choice" in low:
        return "Player's Choice"
    if "nintendo selects" in low:
        return "Nintendo Selects"
    if "the best" in low:
        return "The Best"
    if "game of the year" in low or "goty" in low:
        return "Game of the Year (GOTY)"
    if "collector" in low:
        return "Collector's Edition"
    if "complete" in low:
        return "Complete Edition"
    if "special" in low:
        return "Special Edition"
    if "limited" in low:
        return "Limited Edition"
    if "director" in low:
        return "Director's Cut"
    return default_label


def clean_rom_title(raw_name: str) -> str:
    t = re.sub(r"\s*\([^)]*\)", "", raw_name).strip()
    return re.sub(r"\s+", " ", t)


def parse_clrmamepro_dat(dat_text: str) -> list[dict]:
    entries: list[dict] = []
    blocks = re.split(r"\ngame\s*\(", dat_text)
    for blk in blocks[1:]:
        end_idx = blk.rfind(")")
        if end_idx != -1:
            blk = blk[:end_idx]
        name_m = re.search(r'^\s*name\s+"([^"]+)"', blk, re.M)
        if not name_m:
            continue
        raw_name = name_m.group(1)
        if SKIP_DUMP_PATTERNS.search(raw_name):
            continue

        reg_m = re.search(r'^\s*region\s+"([^"]+)"', blk, re.M)
        ser_m = re.search(r'^\s*serial\s+"([^"]+)"', blk, re.M)
        if not ser_m:
            ser_m = re.search(r'\bserial\s+"([^"]+)"', blk)
        year_m = re.search(r'^\s*releaseyear\s+"?(\d{4})"?', blk, re.M)

        entries.append(
            {
                "raw_name": raw_name,
                "region_raw": reg_m.group(1) if reg_m else "",
                "serial": ser_m.group(1).strip() if ser_m else None,
                "year": int(year_m.group(1)) if year_m else None,
            }
        )
    return entries


def parse_releaseyear_dat(dat_text: str) -> dict[str, int]:
    years: dict[str, int] = {}
    for blk in re.split(r"\ngame\s*\(", dat_text)[1:]:
        name_m = re.search(r'^\s*name\s+"([^"]+)"', blk, re.M)
        year_m = re.search(r'^\s*releaseyear\s+"?(\d{4})"?', blk, re.M)
        if name_m and year_m:
            y = int(year_m.group(1))
            if 1975 <= y <= 2026:
                years[normalize_key(clean_rom_title(name_m.group(1)))] = y
    return years


def fetch_boxart_index(thumb_repo: str) -> tuple[dict[str, str], dict[str, str]]:
    """Retorna (exact_by_raw_stem, fallback_by_norm_title) de capas reais no GitHub (via git tree sem rate limit)."""
    exact: dict[str, str] = {}
    by_norm_title: dict[str, str] = {}
    try:
        with tempfile.TemporaryDirectory() as td:
            subprocess.run(
                [
                    "git",
                    "clone",
                    "--quiet",
                    "--filter=blob:none",
                    "--no-checkout",
                    "--depth=1",
                    f"https://github.com/libretro-thumbnails/{thumb_repo}.git",
                    td,
                ],
                check=True,
                timeout=45,
            )
            files = (
                subprocess.check_output(
                    ["git", "-C", td, "ls-tree", "--name-only", "HEAD:Named_Boxarts"],
                    timeout=20,
                )
                .decode("utf-8", errors="replace")
                .splitlines()
            )
            for path in files:
                if not path.lower().endswith(".png"):
                    continue
                stem = path[:-4]
                url = (
                    f"https://raw.githubusercontent.com/libretro-thumbnails/{thumb_repo}"
                    f"/master/Named_Boxarts/{urllib.parse.quote(path)}"
                )
                exact[stem] = url
                norm = normalize_key(clean_rom_title(stem))
                if norm and (norm not in by_norm_title or "(USA)" in stem):
                    by_norm_title[norm] = url
    except Exception as e:
        print(f"    [aviso] Sem índice de capas para {thumb_repo}: {e}")
    return exact, by_norm_title


def fetch_wiki_section_titles(page: str, section_regex: str, occurrence: int = 0) -> list[str]:
    url = (
        f"https://en.wikipedia.org/w/api.php?action=parse&page={urllib.parse.quote(page)}"
        f"&redirects=1&prop=wikitext&format=json"
    )
    data = http_get_json(url)
    wikitext: str = data["parse"]["wikitext"]["*"]
    matches = list(re.finditer(section_regex, wikitext))
    if len(matches) <= occurrence:
        return []
    start = matches[occurrence].end()
    next_heading = re.search(r"\n==+[^=]", wikitext[start:])
    section_body = (
        wikitext[start : start + next_heading.start()] if next_heading else wikitext[start:]
    )

    titles: list[str] = []
    for line in section_body.splitlines():
        line = line.strip()
        if not line.startswith("*"):
            continue
        line = re.sub(r"<ref[^>]*>.*?</ref>", "", line)
        line = re.sub(r"<ref[^/]*/>", "", line)
        line = re.sub(r"<!--.*?-->", "", line)
        link_m = re.search(r"\[\[([^\]]+)\]\]", line)
        if link_m:
            display = link_m.group(1).split("|")[-1].strip()
        else:
            display = re.sub(r"^\*+\s*", "", line).replace("''", "").strip()
        display = re.sub(r"\s*\((Europe Only|North America|PAL|PS1|PS2|PSP|PS4|Wii|N64|SNES|Xbox)[^)]*\)", "", display, flags=re.I)
        display = re.sub(r"\s*[–-]\s*(Game of the Year|GOTY|Complete|Ultimate).*$", "", display, flags=re.I)
        display = display.replace("''", "").strip(" ;,.")
        if display and len(display) >= 2:
            titles.append(display)
    seen: set[str] = set()
    out: list[str] = []
    for t in titles:
        k = normalize_key(t)
        if k and k not in seen:
            seen.add(k)
            out.append(t)
    return out


def parse_wiki_software_table(
    page: str,
    require_dagger: bool = False,
    skip_digital_marker: bool = False,
) -> list[dict]:
    url = (
        f"https://en.wikipedia.org/w/api.php?action=parse&page={urllib.parse.quote(page)}"
        f"&redirects=1&prop=wikitext&format=json"
    )
    data = http_get_json(url, timeout=30)
    txt: str = data["parse"]["wikitext"]["*"]
    idx = txt.find('id="softwarelist"')
    if idx == -1:
        idx = txt.find("wikitable")
    if idx == -1:
        return []
    table_txt = txt[idx:]
    end_tbl = table_txt.find("\n|}")
    if end_tbl != -1:
        table_txt = table_txt[:end_tbl]

    rows = re.split(r"\n\|-\s*\n", table_txt)
    items: list[dict] = []
    for row in rows:
        if "!scope=" in row and "Title" in row:
            continue
        if require_dagger and "{{dagger}}" not in row and "†" not in row:
            continue
        if skip_digital_marker and re.search(r"\|\s*D\s*(?:\||$)", row, re.M):
            continue

        lines = [l.strip() for l in row.splitlines() if l.strip()]
        if not lines:
            continue
        first_line = lines[0]
        if not (first_line.startswith("!") or first_line.startswith("|")):
            continue

        # Extrai título da primeira célula
        cell = re.sub(r"^[!|]\s*", "", first_line)
        if "|" in cell and "[[" not in cell.split("|", 1)[0]:
            # Remove atributos de tabela tipo scope="row" | Título
            parts = cell.split("|")
            if any(attr in parts[0] for attr in ("scope", "id=", "style", "rowspan", "colspan")):
                cell = "|".join(parts[1:])

        cell = re.sub(r"\{\{dagger\}\}|†|\{\{[^}]+\}\}", "", cell)
        cell = re.sub(r"<ref[^>]*>.*?</ref>|<ref[^/]*/>", "", cell)
        link_m = re.search(r"\[\[([^\]]+)\]\]", cell)
        if link_m:
            title = link_m.group(1).split("|")[-1].strip()
        else:
            title = cell.replace("''", "").strip()
        title = re.sub(r"\s+", " ", title).strip(" |'\"")
        if not title or len(title) < 2 or title.lower() in ("title", "key"):
            continue

        # Tenta extrair ano da linha inteira
        year_m = re.search(r"\b(201\d|202\d)\b", row)
        year = int(year_m.group(1)) if year_m else None

        items.append({"title": title, "year": year})
    return items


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
    req = urllib.request.Request(
        f"{base_url}/rest/v1/{path}", data=payload, headers=headers, method=method
    )
    try:
        with urllib.request.urlopen(req, timeout=35) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Supabase {method} {path} HTTP {e.code}: {err_body}") from e


def fetch_catalog_map(base_url: str, secret_key: str, platform: str) -> dict[str, dict]:
    by_norm: dict[str, dict] = {}
    offset = 0
    limit = 1000
    enc_plat = urllib.parse.quote(platform)
    while True:
        rows = supabase_request(
            base_url,
            secret_key,
            "GET",
            f"games_catalog?select=id,title,platform&platform=eq.{enc_plat}&limit={limit}&offset={offset}",
        )
        if not rows:
            break
        for r in rows:
            by_norm[normalize_key(r["title"])] = r
        if len(rows) < limit:
            break
        offset += limit
    return by_norm


def chunked(items: list, size: int):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def upsert_platform_data(
    base_url: str,
    secret_key: str,
    platform: str,
    catalog_rows: list[dict],
    edition_rows: list[dict],
) -> tuple[int, int]:
    existing = fetch_catalog_map(base_url, secret_key, platform)
    to_insert_cat = [
        r for r in catalog_rows if normalize_key(r["title"]) not in existing
    ]

    for batch in chunked(to_insert_cat, 300):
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

    all_cat = fetch_catalog_map(base_url, secret_key, platform)

    dedup_ed: list[dict] = []
    seen: set[tuple[str, str, str, str]] = set()
    for ed in edition_rows:
        norm = normalize_key(ed["title"])
        key = (
            norm,
            ed["region"].lower(),
            ed["edition_label"].lower(),
            (ed.get("serial_code") or "").lower(),
        )
        if key in seen:
            continue
        seen.add(key)
        cat_match = all_cat.get(norm)
        row = {k: v for k, v in ed.items() if k != "_norm"}
        row["catalog_id"] = cat_match["id"] if cat_match else None
        dedup_ed.append(row)

    for batch in chunked(dedup_ed, 350):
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

    return len(all_cat), len(dedup_ed)


def main() -> None:
    env = load_env(ENV_PATH)
    base_url = env["SUPABASE_URL"].rstrip("/")
    secret_key = env["SUPABASE_SECRET_KEY"]
    only_filter = set(sys.argv[1:]) if len(sys.argv) > 1 else None

    print("=== Baixando listas oficiais de edições da Wikipedia ===")
    wiki_labels: dict[str, list[tuple[list[str], str, str]]] = {
        "PS1": [
            (fetch_wiki_section_titles("PlayStation_Hits", r"===PlayStation===", 0), "Greatest Hits", "NTSC-U (Região 1)"),
            (fetch_wiki_section_titles("Essentials_(PlayStation)", r"===PlayStation titles===", 0), "Platinum", "PAL (Região 2)"),
        ],
        "PS2": [
            (fetch_wiki_section_titles("PlayStation_Hits", r"===PlayStation 2===", 0), "Greatest Hits", "NTSC-U (Região 1)"),
            (fetch_wiki_section_titles("Essentials_(PlayStation)", r"===PlayStation 2 titles===", 0), "Platinum", "PAL (Região 2)"),
        ],
        "PSP": [
            (fetch_wiki_section_titles("PlayStation_Hits", r"===PlayStation Portable===", 0), "Greatest Hits", "NTSC-U (Região 1)"),
            (fetch_wiki_section_titles("Essentials_(PlayStation)", r"===PlayStation Portable titles===", 0), "Platinum", "PAL (Região 2)"),
            (fetch_wiki_section_titles("Essentials_(PlayStation)", r"===PlayStation Portable titles===", 1), "Essentials", "PAL (Região 2)"),
        ],
        "PS4": [
            (fetch_wiki_section_titles("PlayStation_Hits", r"==== PlayStation Hits titles for North America", 0), "PlayStation Hits", "NTSC-U (Região 1)"),
            (fetch_wiki_section_titles("PlayStation_Hits", r"==== PlayStation Hits titles for the PAL region", 0), "PlayStation Hits", "PAL (Região 2)"),
            (fetch_wiki_section_titles("Essentials_(PlayStation)", r"=== PlayStation 4 \(PAL\) ===", 0), "PlayStation Hits", "PAL (Região 2)"),
        ],
        "Xbox": [
            (fetch_wiki_section_titles("Xbox_Classics", r"===Games in ''Platinum Hits'' series===", 0), "Platinum Hits", "NTSC-U (Região 1)"),
            (fetch_wiki_section_titles("Xbox_Classics", r"===Games in ''Classics'' series", 0), "Classics", "PAL (Região 2)"),
            (fetch_wiki_section_titles("Xbox_Classics", r"===Games in ''Platinum Collection'' series===", 0), "Platinum Collection", "NTSC-J (Região 3)"),
        ],
        "Xbox 360": [
            (fetch_wiki_section_titles("Xbox_Classics", r"===Games in Xbox 360 Platinum Hits", 0), "Platinum Hits", "NTSC-U (Região 1)"),
            (fetch_wiki_section_titles("Xbox_Classics", r"===Games in Xbox 360 Classics", 0), "Classics", "PAL (Região 2)"),
            (fetch_wiki_section_titles("Xbox_Classics", r"===Games in Xbox 360 Platinum Collection", 0), "Platinum Collection", "NTSC-J (Região 3)"),
        ],
        "Xbox One": [
            (fetch_wiki_section_titles("Xbox_Classics", r"===Games in ''Greatest Hits'' for Xbox One series===", 0), "Greatest Hits", "NTSC-U (Região 1)"),
        ],
        "SNES": [
            (fetch_wiki_section_titles("Nintendo_Selects", r"=== Super Nintendo Entertainment System ===", 0), "Player's Choice", "NTSC-U (Região 1)"),
        ],
        "N64": [
            (fetch_wiki_section_titles("Nintendo_Selects", r"=== Nintendo 64 ===", 0), "Player's Choice", "NTSC-U (Região 1)"),
        ],
        "GameCube": [
            (fetch_wiki_section_titles("Nintendo_Selects", r"=== GameCube ===", 0), "Player's Choice", "NTSC-U (Região 1)"),
        ],
        "Nintendo Wii": [
            (fetch_wiki_section_titles("Nintendo_Selects", r"=== Wii ===", 0), "Nintendo Selects", "NTSC-U (Região 1)"),
        ],
        "Wii U": [
            (fetch_wiki_section_titles("Nintendo_Selects", r"=== Wii U ===", 0), "Nintendo Selects", "NTSC-U (Região 1)"),
        ],
        "Nintendo 3DS": [
            (fetch_wiki_section_titles("Nintendo_Selects", r"=== Nintendo 3DS ===", 0), "Nintendo Selects", "NTSC-U (Região 1)"),
        ],
    }

    # Carrega x360db para enriquecer Xbox 360
    x360_meta: dict[str, dict] = {}
    try:
        x360_list = http_get_json(
            "https://raw.githubusercontent.com/xenia-manager/x360db/main/games.json",
            timeout=30,
        )
        for item in x360_list:
            t = (item.get("title") or "").strip()
            if not t:
                continue
            y = None
            rd = item.get("release_date") or ""
            if len(rd) >= 4 and rd[:4].isdigit():
                y = int(rd[:4])
            x360_meta[normalize_key(t)] = {
                "title": t,
                "cover_url": item.get("boxart"),
                "publisher": item.get("publisher"),
                "developer": item.get("developer"),
                "year": y,
                "genres": item.get("genre") or [],
            }
        print(f"x360db carregado: {len(x360_meta)} entradas.")
    except Exception as e:
        print(f"[aviso] Falha ao carregar x360db: {e}")

    # Plataformas baseadas em DATs Redump / No-Intro
    dat_platforms = [
        ("PS1", "metadat/redump/Sony - PlayStation.dat", "Sony_-_PlayStation", None),
        ("PS2", "metadat/redump/Sony - PlayStation 2.dat", "Sony_-_PlayStation_2", None),
        ("PSP", "metadat/redump/Sony - PlayStation Portable.dat", "Sony_-_PlayStation_Portable", "metadat/releaseyear/Sony - PlayStation Portable.dat"),
        ("PS Vita", "metadat/no-intro/Sony - PlayStation Vita.dat", "Sony_-_PlayStation_Vita", None),
        ("Xbox", "metadat/redump/Microsoft - Xbox.dat", "Microsoft_-_Xbox", None),
        ("Xbox 360", "metadat/redump/Microsoft - Xbox 360.dat", "Microsoft_-_Xbox_360", None),
        ("GameCube", "metadat/redump/Nintendo - GameCube.dat", "Nintendo_-_GameCube", None),
        ("Nintendo Wii", "metadat/redump/Nintendo - Wii.dat", "Nintendo_-_Wii", None),
        ("Nintendo DS", "metadat/no-intro/Nintendo - Nintendo DS.dat", "Nintendo_-_Nintendo_DS", "metadat/releaseyear/Nintendo - Nintendo DS.dat"),
        ("Nintendo 3DS", "metadat/no-intro/Nintendo - Nintendo 3DS.dat", "Nintendo_-_Nintendo_3DS", None),
        ("N64", "metadat/no-intro/Nintendo - Nintendo 64.dat", "Nintendo_-_Nintendo_64", "metadat/releaseyear/Nintendo - Nintendo 64.dat"),
        ("SNES", "metadat/no-intro/Nintendo - Super Nintendo Entertainment System.dat", "Nintendo_-_Super_Nintendo_Entertainment_System", "metadat/releaseyear/Nintendo - Super Nintendo Entertainment System.dat"),
        ("NES", "metadat/no-intro/Nintendo - Nintendo Entertainment System.dat", "Nintendo_-_Nintendo_Entertainment_System", "metadat/releaseyear/Nintendo - Nintendo Entertainment System.dat"),
        ("Mega Drive", "metadat/no-intro/Sega - Mega Drive - Genesis.dat", "Sega_-_Mega_Drive_-_Genesis", "metadat/releaseyear/Sega - Mega Drive - Genesis.dat"),
    ]

    summary: dict[str, tuple[int, int]] = {}
    region_prio = {
        "NTSC-U (Região 1)": 1,
        "Brasil / América Latina": 2,
        "PAL (Região 2)": 3,
        "Região Livre / Outra": 4,
        "NTSC-A (Ásia)": 5,
        "NTSC-J (Região 3)": 6,
        "NTSC-K (Coreia)": 7,
    }

    for platform, dat_path, thumb_repo, year_path in dat_platforms:
        if only_filter and platform not in only_filter:
            continue
        print(f"\n>>> Processando {platform}...")
        dat_url = f"https://raw.githubusercontent.com/libretro/libretro-database/master/{urllib.parse.quote(dat_path)}"
        dat_text = http_get_text(dat_url, timeout=45)
        entries = parse_clrmamepro_dat(dat_text)
        year_map = {}
        if year_path:
            try:
                y_url = f"https://raw.githubusercontent.com/libretro/libretro-database/master/{urllib.parse.quote(year_path)}"
                year_map = parse_releaseyear_dat(http_get_text(y_url, timeout=30))
            except Exception:
                pass

        exact_covers, norm_covers = fetch_boxart_index(thumb_repo)
        print(f"    DAT: {len(entries)} entradas | Capas verificadas: {len(exact_covers)}")

        cat_by_norm: dict[str, dict] = {}
        editions_by_key: dict[tuple[str, str, str], dict] = {}

        for ent in entries:
            raw_name = ent["raw_name"]
            title = clean_rom_title(raw_name)
            norm = normalize_key(title)
            if not norm:
                continue

            region = map_region(ent["region_raw"], raw_name)
            edition_label = detect_edition_from_rom(raw_name)
            cover_url = exact_covers.get(raw_name) or norm_covers.get(norm)
            year = ent["year"] or year_map.get(norm)
            publisher = None
            developer = None
            genres: list[str] = []

            if platform == "Xbox 360" and norm in x360_meta:
                xm = x360_meta[norm]
                cover_url = cover_url or xm["cover_url"]
                year = year or xm["year"]
                publisher = xm["publisher"]
                developer = xm["developer"]
                genres = xm["genres"]

            prio = region_prio.get(region, 9)
            if norm not in cat_by_norm or prio < cat_by_norm[norm]["_prio"]:
                cat_by_norm[norm] = {
                    "_prio": prio,
                    "title": title,
                    "platform": platform,
                    "item_type": "game",
                    "cover_url": cover_url,
                    "release_year": year,
                    "genres": genres,
                    "publisher": publisher,
                    "verified_scans": 1,
                }

            ed_key = (norm, region, edition_label)
            if ed_key not in editions_by_key or (ent["serial"] and not editions_by_key[ed_key]["serial_code"]):
                editions_by_key[ed_key] = {
                    "_norm": norm,
                    "serial_code": ent["serial"],
                    "title": title,
                    "platform": platform,
                    "region": region,
                    "edition_label": edition_label,
                    "cover_url": cover_url,
                    "release_year": year,
                    "publisher": publisher,
                    "developer": developer,
                    "languages": None,
                    "source": "redump-nointro",
                }

        # Adiciona variações oficiais da Wikipedia (Greatest Hits, Platinum, Player's Choice, Nintendo Selects, etc.)
        for titles_list, label_name, reg_label in wiki_labels.get(platform, []):
            for wt in titles_list:
                wnorm = normalize_key(wt)
                if not wnorm:
                    continue
                ref = (
                    editions_by_key.get((wnorm, reg_label, "Black Label"))
                    or next((v for k, v in editions_by_key.items() if k[0] == wnorm), None)
                )
                canonical_title = ref["title"] if ref else wt
                if wnorm not in cat_by_norm:
                    cat_by_norm[wnorm] = {
                        "_prio": 8,
                        "title": canonical_title,
                        "platform": platform,
                        "item_type": "game",
                        "cover_url": ref["cover_url"] if ref else norm_covers.get(wnorm),
                        "release_year": ref["release_year"] if ref else year_map.get(wnorm),
                        "genres": [],
                        "publisher": ref["publisher"] if ref else None,
                        "verified_scans": 1,
                    }
                ed_key = (wnorm, reg_label, label_name)
                if ed_key not in editions_by_key:
                    editions_by_key[ed_key] = {
                        "_norm": wnorm,
                        "serial_code": ref["serial_code"] if ref else None,
                        "title": canonical_title,
                        "platform": platform,
                        "region": reg_label,
                        "edition_label": label_name,
                        "cover_url": ref["cover_url"] if ref else norm_covers.get(wnorm),
                        "release_year": ref["release_year"] if ref else year_map.get(wnorm),
                        "publisher": ref["publisher"] if ref else None,
                        "developer": ref["developer"] if ref else None,
                        "languages": None,
                        "source": "wikipedia-labels",
                    }

        cat_rows = [{k: v for k, v in r.items() if k != "_prio"} for r in cat_by_norm.values()]
        ed_rows = list(editions_by_key.values())
        cat_count, ed_count = upsert_platform_data(base_url, secret_key, platform, cat_rows, ed_rows)
        summary[platform] = (cat_count, ed_count)
        print(f"    -> Salvo {platform}: {cat_count} jogos | {ed_count} edições")

    # Plataformas modernas via Wikipedia (Wii U dagger físico, Switch sem D, PS4, PS5, Xbox One)
    wiki_console_pages = [
        ("Wii U", ["List_of_Wii_U_games"], True, False),
        (
            "Nintendo Switch",
            [
                "List_of_Nintendo_Switch_games_(0–9)",
                "List_of_Nintendo_Switch_games_(A–Am)",
                "List_of_Nintendo_Switch_games_(An–Az)",
                "List_of_Nintendo_Switch_games_(B)",
                "List_of_Nintendo_Switch_games_(C–G)",
                "List_of_Nintendo_Switch_games_(H–P)",
                "List_of_Nintendo_Switch_games_(Q–Z)",
            ],
            False,
            True,
        ),
        ("PS4", ["List_of_PlayStation_4_games_(A–L)", "List_of_PlayStation_4_games_(M–Z)"], False, False),
        ("PS5", ["List_of_PlayStation_5_games"], False, False),
        ("Xbox One", ["List_of_Xbox_One_games_(A–L)", "List_of_Xbox_One_games_(M–Z)"], False, False),
    ]

    for platform, pages, req_dagger, skip_d in wiki_console_pages:
        if only_filter and platform not in only_filter:
            continue
        print(f"\n>>> Processando {platform} (Wikipedia)...")
        cat_by_norm: dict[str, dict] = {}
        editions_by_key: dict[tuple[str, str, str], dict] = {}
        for p in pages:
            try:
                rows = parse_wiki_software_table(p, require_dagger=req_dagger, skip_digital_marker=skip_d)
                for row in rows:
                    t = row["title"]
                    norm = normalize_key(t)
                    if not norm:
                        continue
                    if norm not in cat_by_norm:
                        cat_by_norm[norm] = {
                            "title": t,
                            "platform": platform,
                            "item_type": "game",
                            "cover_url": None,
                            "release_year": row["year"],
                            "genres": [],
                            "publisher": None,
                            "verified_scans": 1,
                        }
                    editions_by_key[(norm, "Global / Multi-Região", "Black Label")] = {
                        "_norm": norm,
                        "serial_code": None,
                        "title": t,
                        "platform": platform,
                        "region": "Global / Multi-Região",
                        "edition_label": "Black Label",
                        "cover_url": None,
                        "release_year": row["year"],
                        "publisher": None,
                        "developer": None,
                        "languages": None,
                        "source": "wikipedia-list",
                    }
            except Exception as e:
                print(f"    [aviso] Erro em {p}: {e}")

        for titles_list, label_name, reg_label in wiki_labels.get(platform, []):
            for wt in titles_list:
                wnorm = normalize_key(wt)
                if not wnorm:
                    continue
                ref = cat_by_norm.get(wnorm)
                canonical_title = ref["title"] if ref else wt
                if wnorm not in cat_by_norm:
                    cat_by_norm[wnorm] = {
                        "title": canonical_title,
                        "platform": platform,
                        "item_type": "game",
                        "cover_url": None,
                        "release_year": None,
                        "genres": [],
                        "publisher": None,
                        "verified_scans": 1,
                    }
                editions_by_key[(wnorm, reg_label, label_name)] = {
                    "_norm": wnorm,
                    "serial_code": None,
                    "title": canonical_title,
                    "platform": platform,
                    "region": reg_label,
                    "edition_label": label_name,
                    "cover_url": None,
                    "release_year": ref["release_year"] if ref else None,
                    "publisher": None,
                    "developer": None,
                    "languages": None,
                    "source": "wikipedia-labels",
                }

        cat_count, ed_count = upsert_platform_data(
            base_url, secret_key, platform, list(cat_by_norm.values()), list(editions_by_key.values())
        )
        summary[platform] = (cat_count, ed_count)
        print(f"    -> Salvo {platform}: {cat_count} jogos | {ed_count} edições")

    print("\n=== RESUMO MULTIPLATAFORMA ===")
    for plat, (c, e) in summary.items():
        print(f"  {plat:18s}: {c:5d} jogos | {e:5d} edições")


if __name__ == "__main__":
    main()
