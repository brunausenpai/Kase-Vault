"""Busca e preenche capas oficiais para as 5 plataformas sem capa (Wii U, Switch, PS4, PS5, Xbox One).

Fontes combinadas (prioridade da maior fidelidade de boxart física para storefront):
1. Wikipedia MediaWiki API (action=query&prop=pageimages&pilicense=any) usando o título exato do artigo
2. libretro-thumbnails/Nintendo_-_Wii_U (454 boxarts oficiais para Wii U)
3. Ephellon/game-store-catalog (capas oficiais PlayStation Store, Xbox Store, Nintendo eShop)
"""

from __future__ import annotations

import json
import re
import subprocess
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

from seed_all_platforms import (
    ENV_PATH,
    UA_HEADERS,
    chunked,
    fetch_boxart_index,
    http_get_json,
    load_env,
    normalize_key,
    supabase_request,
)

STORE_CLEAN_SUFFIX = re.compile(
    r"\s*(?:-|–|:)?\s*(?:PS4\s*&\s*PS5|PS4|PS5|Xbox One|Xbox Series X\|S|"
    r"Nintendo Switch|Switch Edition|Standard Edition|Digital Edition|Bundle)\b.*$",
    re.I,
)


def extract_wiki_link_map(
    page: str,
    require_dagger: bool = False,
    skip_digital_marker: bool = False,
) -> dict[str, str]:
    """Mapeia normalize_key(display_title) -> Wikipedia_Article_Title."""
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
        return {}
    table_txt = txt[idx:]
    end_tbl = table_txt.find("\n|}")
    if end_tbl != -1:
        table_txt = table_txt[:end_tbl]

    mapping: dict[str, str] = {}
    for row in re.split(r"\n\|-\s*\n", table_txt):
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
        cell = re.sub(r"^[!|]\s*", "", first_line)
        if "|" in cell and "[[" not in cell.split("|", 1)[0]:
            parts = cell.split("|")
            if any(attr in parts[0] for attr in ("scope", "id=", "style", "rowspan", "colspan")):
                cell = "|".join(parts[1:])
        cell = re.sub(r"\{\{dagger\}\}|†|\{\{[^}]+\}\}", "", cell)
        cell = re.sub(r"<ref[^>]*>.*?</ref>|<ref[^/]*/>", "", cell)
        link_m = re.search(r"\[\[([^\]]+)\]\]", cell)
        if not link_m:
            continue
        inner = link_m.group(1)
        target = inner.split("|")[0].strip()
        display = inner.split("|")[-1].strip()
        display = re.sub(r"\s+", " ", display).strip(" |'\"")
        norm = normalize_key(display)
        if norm and target and "#" not in target:
            mapping[norm] = target
    return mapping


def fetch_wikipedia_covers_batch(article_titles: list[str]) -> dict[str, str]:
    """Consulta pageimages (pilicense=any) em lotes de 50 artigos."""
    out: dict[str, str] = {}
    unique_articles = list(dict.fromkeys(article_titles))
    for batch in chunked(unique_articles, 45):
        joined = "|".join(batch)
        url = (
            "https://en.wikipedia.org/w/api.php?action=query&prop=pageimages"
            "&piprop=thumbnail&pilicense=any&pithumbsize=500&redirects=1&format=json"
            f"&titles={urllib.parse.quote(joined)}"
        )
        try:
            d = http_get_json(url, timeout=20)
            q = d.get("query", {})
            # Mapeia redirects e normalizations de volta pro título solicitado
            norm_map = {n["to"]: n["from"] for n in q.get("normalized", [])}
            redir_map = {r["to"]: r["from"] for r in q.get("redirects", [])}
            for page in q.get("pages", {}).values():
                thumb = page.get("thumbnail", {}).get("source")
                if not thumb:
                    continue
                resolved_title = page.get("title", "")
                clean_thumb = thumb.split("?")[0]
                out[resolved_title] = clean_thumb
                orig1 = redir_map.get(resolved_title)
                if orig1:
                    out[orig1] = clean_thumb
                    orig2 = norm_map.get(orig1)
                    if orig2:
                        out[orig2] = clean_thumb
                orig_n = norm_map.get(resolved_title)
                if orig_n:
                    out[orig_n] = clean_thumb
        except Exception:
            pass
    return out


def build_store_catalog_index(repo_dir: Path) -> dict[str, dict[str, str]]:
    """Indexa capas do Ephellon/game-store-catalog por plataforma."""
    folder_to_platforms = {
        "ps4": ["PS4"],
        "ps5": ["PS5"],
        "psn": ["PS4", "PS5"],
        "xbox-console": ["Xbox One"],
        "xbox": ["Xbox One"],
        "nintendo": ["Nintendo Switch", "Wii U"],
    }
    index: dict[str, dict[str, str]] = {
        "PS4": {},
        "PS5": {},
        "Xbox One": {},
        "Nintendo Switch": {},
        "Wii U": {},
    }
    for folder, plats in folder_to_platforms.items():
        fpath = repo_dir / folder
        if not fpath.is_dir():
            continue
        for jf in fpath.glob("*.json"):
            try:
                items = json.loads(jf.read_text(encoding="utf-8"))
                if not isinstance(items, list):
                    continue
                for item in items:
                    name = (item.get("name") or "").strip()
                    img = (item.get("image") or "").strip()
                    if not name or not img or not img.startswith("http"):
                        continue
                    norm_full = normalize_key(name)
                    cleaned = STORE_CLEAN_SUFFIX.sub("", name).strip()
                    norm_clean = normalize_key(cleaned)
                    for p in plats:
                        if norm_full:
                            index[p].setdefault(norm_full, img)
                        if norm_clean:
                            index[p].setdefault(norm_clean, img)
            except Exception:
                continue
    return index


def fetch_missing_rows(base_url: str, secret_key: str, table: str, platform: str) -> list[dict]:
    enc_plat = urllib.parse.quote(platform)
    rows: list[dict] = []
    offset = 0
    limit = 1000
    while True:
        chunk = supabase_request(
            base_url,
            secret_key,
            "GET",
            f"{table}?select=*&platform=eq.{enc_plat}&cover_url=is.null&limit={limit}&offset={offset}",
        )
        if not chunk:
            break
        rows.extend(chunk)
        if len(chunk) < limit:
            break
        offset += limit
    return rows


def push_cover_updates(base_url: str, secret_key: str, table: str, updates: list[dict]) -> int:
    for batch in chunked(updates, 350):
        supabase_request(
            base_url,
            secret_key,
            "POST",
            f"{table}?on_conflict=id",
            batch,
            {"Prefer": "resolution=merge-duplicates,return=minimal"},
        )
    return len(updates)


def main() -> None:
    env = load_env(ENV_PATH)
    base_url = env["SUPABASE_URL"].rstrip("/")
    secret_key = env["SUPABASE_SECRET_KEY"]

    print("1/3 Clonando Ephellon/game-store-catalog (shallow)...", flush=True)
    with tempfile.TemporaryDirectory() as td:
        subprocess.run(
            [
                "git",
                "clone",
                "--quiet",
                "--depth=1",
                "https://github.com/Ephellon/game-store-catalog.git",
                td,
            ],
            check=True,
            timeout=90,
        )
        store_covers = build_store_catalog_index(Path(td))
    for p, m in store_covers.items():
        print(f"    Store catalog {p}: {len(m)} capas", flush=True)

    print("2/3 Buscando boxarts Wii U via libretro-thumbnails...", flush=True)
    _, wiiu_boxarts = fetch_boxart_index("Nintendo_-_Wii_U")
    print(f"    Wii U boxarts: {len(wiiu_boxarts)}", flush=True)

    wiki_sources = {
        "Wii U": (["List_of_Wii_U_games"], True, False),
        "Nintendo Switch": (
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
        "PS4": (["List_of_PlayStation_4_games_(A–L)", "List_of_PlayStation_4_games_(M–Z)"], False, False),
        "PS5": (["List_of_PlayStation_5_games"], False, False),
        "Xbox One": (["List_of_Xbox_One_games_(A–L)", "List_of_Xbox_One_games_(M–Z)"], False, False),
    }

    print("3/3 Cruzando capas (Wikipedia + libretro + Store) e salvando no Supabase...", flush=True)
    for platform, (pages, req_dagger, skip_d) in wiki_sources.items():
        print(f"\n>>> {platform}...", flush=True)
        wiki_links: dict[str, str] = {}
        for p in pages:
            try:
                wiki_links.update(extract_wiki_link_map(p, req_dagger, skip_d))
            except Exception as e:
                print(f"    [aviso] {p}: {e}", flush=True)

        cat_rows = fetch_missing_rows(base_url, secret_key, "games_catalog", platform)
        ed_rows = fetch_missing_rows(base_url, secret_key, "game_editions", platform)

        # Coleta artigos da Wikipedia para todos os títulos faltantes dessa plataforma
        needed_articles: dict[str, str] = {}
        for r in cat_rows + ed_rows:
            norm = normalize_key(r["title"])
            article = wiki_links.get(norm) or r["title"]
            needed_articles[norm] = article

        wiki_covers_by_article = fetch_wikipedia_covers_batch(list(needed_articles.values()))
        print(
            f"    Faltantes cat/ed: {len(cat_rows)}/{len(ed_rows)} | Capas Wikipedia: {len(wiki_covers_by_article)}",
            flush=True,
        )

        def resolve_cover(title: str) -> str | None:
            norm = normalize_key(title)
            art = needed_articles.get(norm, title)
            if art in wiki_covers_by_article:
                return wiki_covers_by_article[art]
            if title in wiki_covers_by_article:
                return wiki_covers_by_article[title]
            if platform == "Wii U" and norm in wiiu_boxarts:
                return wiiu_boxarts[norm]
            sc = store_covers.get(platform, {})
            if norm in sc:
                return sc[norm]
            return None

        cat_updates = []
        for r in cat_rows:
            c = resolve_cover(r["title"])
            if c:
                r["cover_url"] = c
                cat_updates.append(r)

        ed_updates = []
        for r in ed_rows:
            c = resolve_cover(r["title"])
            if c:
                r["cover_url"] = c
                ed_updates.append(r)

        cat_n = push_cover_updates(base_url, secret_key, "games_catalog", cat_updates)
        ed_n = push_cover_updates(base_url, secret_key, "game_editions", ed_updates)
        print(f"    -> Capas preenchidas: games_catalog={cat_n} | game_editions={ed_n}", flush=True)


if __name__ == "__main__":
    main()
