"""Preenche cover_url em lote no Supabase para plataformas que ficaram sem capas."""

from __future__ import annotations

import urllib.parse

from seed_all_platforms import (
    ENV_PATH,
    chunked,
    fetch_boxart_index,
    load_env,
    normalize_key,
    supabase_request,
)

TARGETS = [
    ("Nintendo DS", "Nintendo_-_Nintendo_DS"),
    ("Nintendo 3DS", "Nintendo_-_Nintendo_3DS"),
    ("N64", "Nintendo_-_Nintendo_64"),
    ("NES", "Nintendo_-_Nintendo_Entertainment_System"),
    ("Mega Drive", "Sega_-_Mega_Drive_-_Genesis"),
]


def backfill_table(
    base_url: str,
    secret_key: str,
    table: str,
    platform: str,
    norm_covers: dict[str, str],
) -> int:
    enc_plat = urllib.parse.quote(platform)
    to_update: list[dict] = []
    offset = 0
    limit = 1000

    while True:
        rows = supabase_request(
            base_url,
            secret_key,
            "GET",
            f"{table}?select=*&platform=eq.{enc_plat}&cover_url=is.null&limit={limit}&offset={offset}",
        )
        if not rows:
            break
        for r in rows:
            url = norm_covers.get(normalize_key(r["title"]))
            if url:
                r["cover_url"] = url
                to_update.append(r)
        if len(rows) < limit:
            break
        offset += limit

    for batch in chunked(to_update, 350):
        supabase_request(
            base_url,
            secret_key,
            "POST",
            f"{table}?on_conflict=id",
            batch,
            {"Prefer": "resolution=merge-duplicates,return=minimal"},
        )

    return len(to_update)


def main() -> None:
    env = load_env(ENV_PATH)
    base_url = env["SUPABASE_URL"].rstrip("/")
    secret_key = env["SUPABASE_SECRET_KEY"]

    for platform, repo in TARGETS:
        print(f">>> Buscando capas de {platform} ({repo})...", flush=True)
        _, norm_covers = fetch_boxart_index(repo)
        print(f"    Capas únicas encontradas: {len(norm_covers)}", flush=True)
        if not norm_covers:
            continue
        cat_upd = backfill_table(base_url, secret_key, "games_catalog", platform, norm_covers)
        ed_upd = backfill_table(base_url, secret_key, "game_editions", platform, norm_covers)
        print(f"    Atualizados -> games_catalog: {cat_upd} | game_editions: {ed_upd}", flush=True)


if __name__ == "__main__":
    main()
