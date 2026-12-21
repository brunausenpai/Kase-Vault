import asyncio
import os
import sys
import time
from collections import Counter
from io import BytesIO
from pathlib import Path
from typing import Any

import aiohttp
import numpy as np
import onnxruntime as ort
import requests
from PIL import Image, ImageFile

ImageFile.LOAD_TRUNCATED_IMAGES = True

ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT_DIR / ".env.local"
ONNX_FP16_PATH = (
    ROOT_DIR
    / "node_modules"
    / "@huggingface"
    / "transformers"
    / ".cache"
    / "Xenova"
    / "clip-vit-base-patch32"
    / "onnx"
    / "vision_model_fp16.onnx"
)
ONNX_Q8_PATH = (
    ROOT_DIR
    / "node_modules"
    / "@huggingface"
    / "transformers"
    / ".cache"
    / "Xenova"
    / "clip-vit-base-patch32"
    / "onnx"
    / "vision_model_quantized.onnx"
)

MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)


def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def rest_headers(key: str) -> dict[str, str]:
    return {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }


def fetch_paginated(url: str, headers: dict[str, str], select: str, filter_qs: str = "") -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    offset = 0
    step = 1000
    s = requests.Session()
    while True:
        qs = f"?select={select}&order=id.asc&limit={step}&offset={offset}"
        if filter_qs:
            qs += f"&{filter_qs}"
        resp = s.get(f"{url}{qs}", headers=headers, timeout=30)
        resp.raise_for_status()
        chunk = resp.json()
        if not chunk:
            break
        rows.extend(chunk)
        if len(chunk) < step:
            break
        offset += step
    return rows


def preprocess_image_bytes(raw: bytes) -> np.ndarray | None:
    try:
        with Image.open(BytesIO(raw)) as im:
            if im.mode == "P":
                im = im.convert("RGBA")
            rgb = im.convert("RGB")
            w, h = rgb.size
            if w < 16 or h < 16:
                return None
            scale = 224.0 / min(w, h)
            nw, nh = max(224, int(w * scale)), max(224, int(h * scale))
            resized = rgb.resize((nw, nh), Image.Resampling.BICUBIC)
            left = (nw - 224) // 2
            top = (nh - 224) // 2
            cropped = resized.crop((left, top, left + 224, top + 224))
            arr = np.asarray(cropped, dtype=np.float32) / 255.0
            arr = (arr - MEAN) / STD
            return np.transpose(arr, (2, 0, 1)).astype(np.float32)
    except Exception:
        return None


def upsert_signatures(base_url: str, key: str, batch: list[dict[str, Any]]) -> None:
    if not batch:
        return
    headers = {
        **rest_headers(key),
        "Prefer": "resolution=ignore-duplicates,return=minimal",
    }
    resp = requests.post(
        f"{base_url}/rest/v1/cover_signatures?on_conflict=cover_url",
        headers=headers,
        json=batch,
        timeout=35,
    )
    if not resp.ok:
        raise RuntimeError(f"Supabase upsert failed {resp.status_code}: {resp.text[:250]}")


async def download_and_preprocess(
    session: aiohttp.ClientSession,
    item: dict[str, Any],
    err_counts: Counter[str],
) -> tuple[dict[str, Any], np.ndarray] | None:
    url = item["cover_url"]
    headers: dict[str, str] = {
        "User-Agent": "KaseRetroCatalogIndexer/1.0 (+https://github.com/VILGAXLOL)",
        "Accept": "image/*,*/*;q=0.8",
    }
    if "gametdb.com" in url:
        headers["Referer"] = "https://www.gametdb.com/"
    elif "wikimedia.org" in url:
        headers["Referer"] = "https://en.wikipedia.org/"

    for attempt in range(2):
        try:
            async with session.get(url, headers=headers, timeout=aiohttp.ClientTimeout(total=8)) as resp:
                if resp.status in (429, 500, 502, 503, 504) and attempt == 0:
                    await asyncio.sleep(0.5)
                    continue
                if resp.status != 200:
                    err_counts[f"http_{resp.status}"] += 1
                    return None
                raw = await resp.read()
                if len(raw) < 400:
                    err_counts["tiny_body"] += 1
                    return None
                px = await asyncio.to_thread(preprocess_image_bytes, raw)
                if px is None:
                    err_counts["bad_image"] += 1
                    return None
                return (item, px)
        except Exception as exc:
            if attempt == 0:
                await asyncio.sleep(0.25)
                continue
            err_counts[type(exc).__name__] += 1
            return None
    return None


async def run_indexer() -> None:
    env = load_env(ENV_PATH)
    supabase_url = env.get("SUPABASE_URL", "").rstrip("/")
    secret_key = env.get("SUPABASE_SECRET_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not supabase_url or not secret_key:
        print("ERRO: SUPABASE_URL ou SUPABASE_SECRET_KEY ausente em .env.local", file=sys.stderr)
        sys.exit(1)

    if ONNX_FP16_PATH.exists():
        model_path = ONNX_FP16_PATH
        providers = ["DmlExecutionProvider", "CPUExecutionProvider"]
    elif ONNX_Q8_PATH.exists():
        model_path = ONNX_Q8_PATH
        providers = ["CPUExecutionProvider"]
    else:
        print("ERRO: modelo CLIP ONNX não encontrado em .cache", file=sys.stderr)
        sys.exit(1)

    print(f"Carregando ONNX: {model_path.name} ({providers[0]})...")
    sess_opts = ort.SessionOptions()
    sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess = ort.InferenceSession(str(model_path), sess_options=sess_opts, providers=providers)
    input_name = sess.get_inputs()[0].name
    print("Providers ativos:", sess.get_providers())

    hdrs = rest_headers(secret_key)
    print("1/3 Lendo assinaturas já indexadas...")
    existing_rows = fetch_paginated(f"{supabase_url}/rest/v1/cover_signatures", hdrs, "cover_url")
    already_done = {r["cover_url"] for r in existing_rows}
    print(f"    Já indexadas: {len(already_done)}")

    print("2/3 Carregando capas únicas de games_catalog e game_editions...")
    catalog_rows = fetch_paginated(
        f"{supabase_url}/rest/v1/games_catalog",
        hdrs,
        "id,title,platform,cover_url",
        "cover_url=not.is.null",
    )
    edition_rows = fetch_paginated(
        f"{supabase_url}/rest/v1/game_editions",
        hdrs,
        "id,catalog_id,title,platform,cover_url",
        "cover_url=not.is.null",
    )

    valid_catalog_ids = {r["id"] for r in catalog_rows}
    valid_edition_ids = {r["id"] for r in edition_rows}

    unique_by_url: dict[str, dict[str, Any]] = {}
    for row in catalog_rows:
        u = (row.get("cover_url") or "").strip()
        if not u or u in already_done:
            continue
        unique_by_url[u] = {
            "cover_url": u,
            "catalog_id": row["id"],
            "edition_id": None,
            "title": row["title"],
            "platform": row["platform"],
        }

    for row in edition_rows:
        u = (row.get("cover_url") or "").strip()
        if not u or u in already_done:
            continue
        cid = row.get("catalog_id")
        if cid not in valid_catalog_ids:
            cid = None
        if u in unique_by_url:
            if not unique_by_url[u]["edition_id"]:
                unique_by_url[u]["edition_id"] = row["id"]
        else:
            unique_by_url[u] = {
                "cover_url": u,
                "catalog_id": cid,
                "edition_id": row["id"] if row["id"] in valid_edition_ids else None,
                "title": row["title"],
                "platform": row["platform"],
            }

    targets = list(unique_by_url.values())
    total = len(targets)
    print(f"    Capas faltantes para indexar: {total}")
    if total == 0:
        print("Todas as capas já estão indexadas!")
        return

    print("3/3 Baixando capas + extraindo CLIP 512-bit na GPU (fila contínua)...")
    t_start = time.time()
    processed = 0
    indexed = 0
    failed = 0
    err_counts: Counter[str] = Counter()
    ready_buffer: list[tuple[dict[str, Any], np.ndarray]] = []
    pending_upload: list[dict[str, Any]] = []

    item_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
    for t in targets:
        item_queue.put_nowait(t)

    num_workers = 48
    for _ in range(num_workers):
        item_queue.put_nowait(None)

    lock = asyncio.Lock()
    gpu_lock = asyncio.Lock()

    async def flush_gpu_and_upload(force: bool = False) -> None:
        nonlocal indexed, ready_buffer, pending_upload
        batch_sub: list[tuple[dict[str, Any], np.ndarray]] = []
        async with lock:
            while len(ready_buffer) >= 64 or (force and ready_buffer):
                take = min(64, len(ready_buffer))
                batch_sub.extend(ready_buffer[:take])
                ready_buffer = ready_buffer[take:]
                if not force and len(batch_sub) >= 64:
                    break
        if batch_sub:
            async with gpu_lock:
                for b_idx in range(0, len(batch_sub), 64):
                    sub = batch_sub[b_idx : b_idx + 64]
                    batch_px = np.stack([x[1] for x in sub], axis=0).astype(np.float32)
                    embeds = sess.run(None, {input_name: batch_px})[0]
                    async with lock:
                        for (item, _), vec in zip(sub, embeds):
                            bits = "".join("1" if float(v) >= 0.0 else "0" for v in vec)
                            pending_upload.append(
                                {
                                    "cover_url": item["cover_url"],
                                    "catalog_id": item["catalog_id"],
                                    "edition_id": item["edition_id"],
                                    "title": item["title"],
                                    "platform": item["platform"],
                                    "embedding_bit": bits,
                                }
                            )
        while True:
            to_send: list[dict[str, Any]] = []
            async with lock:
                if len(pending_upload) >= 350 or (force and pending_upload):
                    to_send = pending_upload[:350]
                    pending_upload = pending_upload[350:]
            if not to_send:
                break
            await asyncio.to_thread(upsert_signatures, supabase_url, secret_key, to_send)
            async with lock:
                indexed += len(to_send)

    connector = aiohttp.TCPConnector(
        limit=64, limit_per_host=16, force_close=True, enable_cleanup_closed=True, ttl_dns_cache=300
    )
    async with aiohttp.ClientSession(connector=connector) as http_session:
        async def worker() -> None:
            nonlocal processed, failed
            while True:
                item = await item_queue.get()
                if item is None:
                    item_queue.task_done()
                    return
                res = await download_and_preprocess(http_session, item, err_counts)
                need_flush = False
                async with lock:
                    processed += 1
                    if res is None:
                        failed += 1
                    else:
                        ready_buffer.append(res)
                        if len(ready_buffer) >= 64:
                            need_flush = True
                    if processed % 1000 == 0 or processed == total:
                        elapsed = time.time() - t_start
                        rate = processed / max(0.1, elapsed)
                        top_err = dict(err_counts.most_common(4))
                        print(
                            f"    [{processed}/{total}] indexadas={indexed + len(pending_upload)} | falhas={failed} {top_err} | {rate:.1f} capas/s | {elapsed:.0f}s",
                            flush=True,
                        )
                if need_flush:
                    await flush_gpu_and_upload(False)
                item_queue.task_done()

        workers = [asyncio.create_task(worker()) for _ in range(num_workers)]
        await asyncio.gather(*workers)
        await flush_gpu_and_upload(True)

    print(f"Concluído! Total gravado nesta execução: {indexed} | Falhas URL/img: {failed} | Tempo: {time.time() - t_start:.1f}s")


if __name__ == "__main__":
    asyncio.run(run_indexer())
