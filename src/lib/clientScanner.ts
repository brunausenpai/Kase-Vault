"use client";

export type ProgressCallback = (status: string, percent?: number) => void;

export interface BarcodeScanOutput {
  barcode: string | null;
  format: string | null;
  engine: "BarcodeDetector" | "zxing-wasm" | null;
}

export interface VlmScanOutput {
  rawText: string;
  titleGuess: string | null;
  platformGuess: string | null;
  itemType: "game" | "console" | "accessory";
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string; format?: string }>>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
}

let zxingPrepared = false;
let ocrWorkerPromise: Promise<import("tesseract.js").Worker> | null = null;
let clipStatePromise: Promise<{
  processor: unknown;
  model: unknown;
  RawImage: typeof import("@huggingface/transformers").RawImage;
}> | null = null;
let vlmStatePromise: Promise<{
  processor: unknown;
  model: unknown;
  RawImage: typeof import("@huggingface/transformers").RawImage;
}> | null = null;

export async function hasWebGpuSupport(): Promise<boolean> {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter?: () => Promise<unknown | null> };
  };
  if (!nav.gpu?.requestAdapter) return false;
  try {
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

export async function detectAllBarcodesClient(file: Blob): Promise<BarcodeScanOutput[]> {
  const found: BarcodeScanOutput[] = [];
  const seenDigits = new Set<string>();

  const pushHit = (
    raw: string | undefined,
    format: string | null,
    engine: "BarcodeDetector" | "zxing-wasm"
  ) => {
    const clean = (raw ?? "").trim();
    const digits = clean.replace(/[^0-9]/g, "");
    if (clean.length < 8 || digits.length < 8 || seenDigits.has(digits)) return;
    seenDigits.add(digits);
    found.push({ barcode: clean, format, engine });
  };

  // 1. Tenta API nativa BarcodeDetector primeiro (rápido no Chrome/Android)
  const win = window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor };
  if (typeof win.BarcodeDetector === "function") {
    try {
      const detector = new win.BarcodeDetector({
        formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39"],
      });
      const bitmap = await createImageBitmap(file);
      try {
        const hits = await detector.detect(bitmap);
        for (const h of hits) {
          pushHit(h.rawValue, h.format ?? "barcode", "BarcodeDetector");
        }
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback para zxing-wasm abaixo
    }
  }

  // 2. Fallback universal WebAssembly (Safari / iOS / Firefox / casos difíceis)
  if (found.length === 0) {
    try {
      const { prepareZXingModule, readBarcodes } = await import("zxing-wasm/reader");
      if (!zxingPrepared) {
        prepareZXingModule({
          overrides: {
            locateFile: (p: string) => (p.endsWith(".wasm") ? "/wasm/zxing_reader.wasm" : p),
          },
        });
        zxingPrepared = true;
      }

      const hits = await readBarcodes(file, {
        tryHarder: true,
        tryRotate: true,
        formats: ["EAN-13", "EAN-8", "UPC-A", "UPC-E", "Code128", "Code39"],
      });
      for (const h of hits) {
        if (h.isValid) {
          pushHit(h.text, String(h.format), "zxing-wasm");
        }
      }
    } catch {
      // Sem código de barras na foto
    }
  }

  return found;
}

export async function detectBarcodeClient(file: Blob): Promise<BarcodeScanOutput> {
  const all = await detectAllBarcodesClient(file);
  return all[0] ?? { barcode: null, format: null, engine: null };
}

async function getOcrWorker(onProgress?: ProgressCallback) {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      onProgress?.("Carregando motor OCR local (Tesseract WASM)...", 10);
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("eng", undefined, {
        logger: (m) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            onProgress?.("Lendo textos e código serial na foto (OCR)...", Math.round(m.progress * 100));
          }
        },
      });
      return worker;
    })().catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

async function rotateImageBlob(file: Blob, degrees: 90 | -90): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.height;
    canvas.height = bitmap.width;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return null;
    }
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    bitmap.close();
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9)
    );
  } catch {
    return null;
  }
}

async function prepareOcrBlob(
  file: Blob,
  opts?: { invert?: boolean; padBg?: string }
): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const w = bitmap.width;
    const h = bitmap.height;
    // Amplia fotos estreitas de lombadas ou blocos pequenos para que letras fiquem nítidas no Tesseract
    const needsUpscale = w < 1600 || h < 180;
    const scale = needsUpscale ? Math.min(3.5, Math.max(2.0, 1600 / Math.max(1, w))) : 1;
    const pad = 24;
    const dw = Math.round(w * scale);
    const dh = Math.round(h * scale);

    const canvas = document.createElement("canvas");
    canvas.width = dw + pad * 2;
    canvas.height = dh + pad * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.fillStyle = opts?.padBg ?? "#14161c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = opts?.invert ? "invert(1) contrast(1.22)" : "contrast(1.18)";
    ctx.drawImage(bitmap, pad, pad, dw, dh);
    bitmap.close();

    return (
      (await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png")
      )) ?? file
    );
  } catch {
    return file;
  }
}

export async function runLocalOcrClient(
  file: Blob,
  onProgress?: ProgressCallback,
  psmMode: string = "3",
  invert = false
): Promise<string> {
  try {
    const worker = await getOcrWorker(onProgress);
    const prepped = await prepareOcrBlob(file, {
      invert,
      padBg: invert ? "#e8eaed" : "#14161c",
    });
    if (psmMode !== "3") {
      await worker.setParameters({ tessedit_pageseg_mode: psmMode as import("tesseract.js").PSM });
    }
    try {
      const {
        data: { text },
      } = await worker.recognize(prepped);
      return text?.trim() ?? "";
    } finally {
      if (psmMode !== "3") {
        await worker.setParameters({ tessedit_pageseg_mode: "3" as import("tesseract.js").PSM });
      }
    }
  } catch {
    return "";
  }
}

async function cropCanvasBlob(
  bitmap: ImageBitmap,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): Promise<Blob | null> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, sw);
    canvas.height = Math.max(1, sh);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92)
    );
  } catch {
    return null;
  }
}

async function runStripOcrPass(blob: Blob, cropCenterBand = false): Promise<string[]> {
  const out: string[] = [];
  try {
    const bm = await createImageBitmap(blob);
    const rw = bm.width;
    const rh = bm.height;
    const sx = cropCenterBand ? Math.round(rw * 0.255) : 0;
    const sw = cropCenterBand ? Math.max(60, Math.round(rw * 0.58)) : rw;
    const stripCount = 8;
    for (let s = 0; s < stripCount; s++) {
      const sy = Math.floor((s * rh) / (stripCount + 1));
      const sh = Math.min(rh - sy, Math.ceil(rh * 0.17));
      if (sh < 24) continue;
      const stripBlob = await cropCanvasBlob(bm, sx, sy, sw, sh);
      if (stripBlob) {
        const stripText = await runLocalOcrClient(stripBlob);
        if (stripText) out.push(stripText);
      }
    }
    bm.close();
  } catch {
    // ignora falha de recorte
  }
  return out;
}

export async function runMultiAngleOcrClient(
  file: Blob,
  forceAllAngles = false,
  onProgress?: ProgressCallback
): Promise<string[]> {
  const texts: string[] = [];
  let aspectRatio = 1;
  try {
    const bm = await createImageBitmap(file);
    aspectRatio = bm.width / Math.max(1, bm.height);

    // Em lombadas horizontais finas (ex.: PS3 real), testa apenas o miolo central sem o logo PS3 à esquerda com PSM 7 (normal + invertido) e borda direita rotacionada
    if (!forceAllAngles && aspectRatio > 2.4) {
      const cx0 = Math.round(bm.width * 0.34);
      const cw = Math.max(80, Math.round(bm.width * 0.45));
      const centerCrop = await cropCanvasBlob(bm, cx0, 0, cw, bm.height);
      if (centerCrop) {
        const lineInv = await runLocalOcrClient(centerCrop, undefined, "7", true);
        const lineNormal = await runLocalOcrClient(centerCrop, undefined, "7", false);
        if (lineInv) texts.push(lineInv);
        if (lineNormal) texts.push(lineNormal);
      }

      const rw = Math.max(60, Math.round(bm.width * 0.22));
      const rightEdge = await cropCanvasBlob(bm, bm.width - rw, 0, rw, bm.height);
      if (rightEdge) {
        for (const sDeg of [90, -90] as const) {
          const rotSerial = await rotateImageBlob(rightEdge, sDeg);
          if (rotSerial) {
            const serialTxt = await runLocalOcrClient(rotSerial, undefined, "6", true);
            if (serialTxt) texts.push(serialTxt);
          }
        }
      }
    }
    bm.close();
  } catch {
    // ignora
  }

  const t0 = await runLocalOcrClient(file, onProgress);

  let inspectRotated = forceAllAngles;
  if (!inspectRotated) {
    const alphaCount = (t0.match(/[a-zA-Z]/g) ?? []).length;
    if (aspectRatio <= 2.4 && (alphaCount < 16 || aspectRatio < 0.65 || aspectRatio > 1.55)) {
      inspectRotated = true;
    }
  }

  if (forceAllAngles) {
    onProgress?.("Lendo faixas de lombadas (0°)...", 38);
    const strips0 = await runStripOcrPass(file, true);
    texts.push(...strips0);
  }

  if (inspectRotated) {
    for (const deg of [-90, 90] as const) {
      onProgress?.(`Lendo lombadas (${deg > 0 ? "+90°" : "-90°"})...`, deg < 0 ? 48 : 64);
      const rot = await rotateImageBlob(file, deg);
      if (rot) {
        const tRot = await runLocalOcrClient(rot);
        if (tRot) texts.push(tRot);
        if (!forceAllAngles && aspectRatio < 0.65) {
          // Lombada única em pé: testa miolo central após girar horizontal
          const rbm = await createImageBitmap(rot);
          const rx0 = Math.round(rbm.width * 0.34);
          const rw = Math.max(80, Math.round(rbm.width * 0.45));
          const rCenter = await cropCanvasBlob(rbm, rx0, 0, rw, rbm.height);
          rbm.close();
          if (rCenter) {
            const rcInv = await runLocalOcrClient(rCenter, undefined, "7", true);
            const rcNorm = await runLocalOcrClient(rCenter, undefined, "7", false);
            if (rcInv) texts.push(rcInv);
            if (rcNorm) texts.push(rcNorm);
          }
        }
        if (forceAllAngles && deg === -90) {
          const stripsRot = await runStripOcrPass(rot, true);
          texts.push(...stripsRot);
        }
      }
    }
  }

  // Coloca t0 após faixas/rotações quando múltiplas leituras rodaram para evitar ruído na frente
  if (t0) texts.push(t0);
  return texts;
}

async function getClipVision(onProgress?: ProgressCallback) {
  if (!clipStatePromise) {
    clipStatePromise = (async () => {
      const { env, AutoProcessor, CLIPVisionModelWithProjection, RawImage } =
        await import("@huggingface/transformers");
      env.allowLocalModels = false;
      env.useBrowserCache = true;

      const useGpu = await hasWebGpuSupport();
      const modelId = "Xenova/clip-vit-base-patch32";
      onProgress?.(
        useGpu
          ? "Preparando comparador visual CLIP (WebGPU)..."
          : "Preparando comparador visual CLIP (WASM)...",
        15
      );

      const loadWith = async (device: "webgpu" | "wasm", dtype: "fp16" | "q8") => {
        const [processor, model] = await Promise.all([
          AutoProcessor.from_pretrained(modelId),
          CLIPVisionModelWithProjection.from_pretrained(modelId, {
            device,
            dtype,
            progress_callback: (info: { status?: string; progress?: number }) => {
              if (info.status === "progress" && typeof info.progress === "number") {
                onProgress?.(
                  `Baixando modelo visual CLIP (${Math.round(info.progress)}%)...`,
                  Math.round(info.progress)
                );
              }
            },
          }),
        ]);
        return { processor, model, RawImage };
      };

      if (useGpu) {
        try {
          return await loadWith("webgpu", "fp16");
        } catch {
          return await loadWith("wasm", "q8");
        }
      }
      return await loadWith("wasm", "q8");
    })().catch((err) => {
      clipStatePromise = null;
      throw err;
    });
  }
  return clipStatePromise;
}

export async function computeClipBitsClient(
  file: Blob,
  onProgress?: ProgressCallback
): Promise<string | null> {
  try {
    const { processor, model, RawImage } = await getClipVision(onProgress);
    onProgress?.("Comparando capa com assinaturas visuais...", 80);
    const img = await RawImage.fromBlob(file);
    const procFn = processor as (i: unknown) => Promise<Record<string, unknown>>;
    const modelFn = model as (i: Record<string, unknown>) => Promise<{
      image_embeds?: { data: Float32Array | number[] };
    }>;
    const inputs = await procFn(img);
    const output = await modelFn(inputs);
    const data = output.image_embeds?.data;
    if (!data || data.length !== 512) return null;

    let bits = "";
    for (let i = 0; i < data.length; i++) {
      bits += data[i] >= 0 ? "1" : "0";
    }
    return bits;
  } catch {
    return null;
  }
}

function getUniformTrimRect(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): { x: number; y: number; w: number; h: number } | null {
  if (w < 64 || h < 64) return null;
  const { data } = ctx.getImageData(0, 0, w, h);
  const px = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    return [data[idx], data[idx + 1], data[idx + 2]];
  };

  // Mediana aproximada pela borda esquerda/topo/direita/baixo
  const cSamples = [
    px(2, 2),
    px(w - 3, 2),
    px(2, h - 3),
    px(w - 3, h - 3),
    px(Math.floor(w / 2), 2),
    px(Math.floor(w / 2), h - 3),
  ];
  const bg = [0, 1, 2].map(
    (ch) => cSamples.reduce((acc, s) => acc + s[ch], 0) / cSamples.length
  );

  const rowDiff = (y: number) => {
    let diff = 0;
    const step = Math.max(1, Math.floor(w / 32));
    let count = 0;
    for (let x = 2; x < w - 2; x += step) {
      const p = px(x, y);
      diff += Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
      count++;
    }
    return count > 0 ? diff / (count * 3) : 999;
  };

  const colDiff = (x: number) => {
    let diff = 0;
    const step = Math.max(1, Math.floor(h / 32));
    let count = 0;
    for (let y = 2; y < h - 2; y += step) {
      const p = px(x, y);
      diff += Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
      count++;
    }
    return count > 0 ? diff / (count * 3) : 999;
  };

  const maxY = Math.floor(h * 0.22);
  const maxX = Math.floor(w * 0.22);
  let top = 0;
  let bottom = 0;
  let left = 0;
  let right = 0;

  while (top < maxY && rowDiff(top) < 16) top++;
  while (bottom < maxY && rowDiff(h - 1 - bottom) < 16) bottom++;
  while (left < maxX && colDiff(left) < 16) left++;
  while (right < maxX && colDiff(w - 1 - right) < 16) right++;

  const nw = w - left - right;
  const nh = h - top - bottom;
  if (top + bottom + left + right < 12) return null;
  if (nw < w * 0.55 || nh < h * 0.55) return null;
  return { x: left, y: top, w: nw, h: nh };
}

export async function computeRegionClipBitsClient(
  file: Blob,
  onProgress?: ProgressCallback
): Promise<Array<{ label: string; bits: string }>> {
  const results: Array<{ label: string; bits: string }> = [];
  try {
    const bitmap = await createImageBitmap(file);
    const w = bitmap.width;
    const h = bitmap.height;

    const ratio = w / Math.max(1, h);
    const specs: Array<{ label: string; sx: number; sy: number; sw: number; sh: number }> = [];

    // Escolhe recortes respeitando a proporção vertical das capas (sem cortar capas ao meio na horizontal)
    if (ratio >= 2.2) {
      specs.push(
        { label: "q1", sx: 0, sy: 0, sw: Math.round(w * 0.27), sh: h },
        { label: "q2", sx: Math.round(w * 0.24), sy: 0, sw: Math.round(w * 0.27), sh: h },
        { label: "q3", sx: Math.round(w * 0.49), sy: 0, sw: Math.round(w * 0.27), sh: h },
        { label: "q4", sx: Math.round(w * 0.73), sy: 0, sw: Math.round(w * 0.27), sh: h }
      );
    } else if (ratio >= 1.55) {
      specs.push(
        { label: "left-third", sx: 0, sy: 0, sw: Math.round(w * 0.36), sh: h },
        { label: "mid-third", sx: Math.round(w * 0.32), sy: 0, sw: Math.round(w * 0.36), sh: h },
        { label: "right-third", sx: Math.round(w * 0.64), sy: 0, sw: Math.round(w * 0.36), sh: h }
      );
    } else if (ratio >= 1.15) {
      specs.push(
        { label: "left-half", sx: 0, sy: 0, sw: Math.round(w * 0.52), sh: h },
        { label: "right-half", sx: Math.round(w * 0.48), sy: 0, sw: Math.round(w * 0.52), sh: h }
      );
    } else {
      specs.push(
        { label: "q-tl", sx: 0, sy: 0, sw: Math.round(w * 0.52), sh: Math.round(h * 0.52) },
        { label: "q-tr", sx: Math.round(w * 0.48), sy: 0, sw: Math.round(w * 0.52), sh: Math.round(h * 0.52) },
        { label: "q-bl", sx: 0, sy: Math.round(h * 0.48), sw: Math.round(w * 0.52), sh: Math.round(h * 0.52) },
        { label: "q-br", sx: Math.round(w * 0.48), sy: Math.round(h * 0.48), sw: Math.round(w * 0.52), sh: Math.round(h * 0.52) }
      );
    }

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const trimCanvas = document.createElement("canvas");
    const trimCtx = trimCanvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return results;
    }

    for (let i = 0; i < specs.length; i++) {
      const sp = specs[i];
      if (sp.sw < 48 || sp.sh < 48) continue;
      // Preserva exatamente a proporção original da capa recortada (evita achatamento 1:1)
      const scale = Math.min(1, 448 / Math.max(sp.sw, sp.sh));
      canvas.width = Math.max(1, Math.round(sp.sw * scale));
      canvas.height = Math.max(1, Math.round(sp.sh * scale));
      ctx.drawImage(bitmap, sp.sx, sp.sy, sp.sw, sp.sh, 0, 0, canvas.width, canvas.height);

      // Remove margens uniformes ao redor de capas (fundo escuro/mesa/colagem) para precisão no CLIP
      let exportCanvas: HTMLCanvasElement = canvas;
      const trim = getUniformTrimRect(ctx, canvas.width, canvas.height);
      if (trim && trimCtx) {
        trimCanvas.width = trim.w;
        trimCanvas.height = trim.h;
        trimCtx.drawImage(canvas, trim.x, trim.y, trim.w, trim.h, 0, 0, trim.w, trim.h);
        exportCanvas = trimCanvas;
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        exportCanvas.toBlob(resolve, "image/jpeg", 0.9)
      );
      if (!blob) continue;
      onProgress?.(`Analisando região ${i + 1}/${specs.length} com CLIP...`, 60 + Math.round(((i + 1) / specs.length) * 30));
      const bits = await computeClipBitsClient(blob);
      if (bits) results.push({ label: sp.label, bits });
    }
    bitmap.close();
  } catch {
    // retorna parciais
  }
  return results;
}

async function getSmolVlm(onProgress?: ProgressCallback) {
  if (!vlmStatePromise) {
    vlmStatePromise = (async () => {
      const { env, AutoProcessor, AutoModelForImageTextToText, RawImage } =
        await import("@huggingface/transformers");
      env.allowLocalModels = false;
      env.useBrowserCache = true;

      const useGpu = await hasWebGpuSupport();
      if (!useGpu) {
        throw new Error("WebGPU não disponível neste navegador.");
      }

      const modelId = "HuggingFaceTB/SmolVLM-256M-Instruct";
      onProgress?.("Baixando IA de Visão WebGPU (SmolVLM-256M)...", 5);

      const [processor, model] = await Promise.all([
        AutoProcessor.from_pretrained(modelId),
        AutoModelForImageTextToText.from_pretrained(modelId, {
          device: "webgpu",
          dtype: "q4f16",
          progress_callback: (info: { status?: string; progress?: number }) => {
            if (info.status === "progress" && typeof info.progress === "number") {
              onProgress?.(
                `Baixando IA de Visão WebGPU (${Math.round(info.progress)}%)...`,
                Math.round(info.progress)
              );
            }
          },
        }),
      ]);

      return { processor, model, RawImage };
    })().catch((err) => {
      vlmStatePromise = null;
      throw err;
    });
  }
  return vlmStatePromise;
}

async function runBrowserVlmPrompt(
  file: Blob,
  instruction: string,
  maxNewTokens: number,
  onProgress?: ProgressCallback
): Promise<string | null> {
  try {
    const { processor, model, RawImage } = await getSmolVlm(onProgress);
    onProgress?.("Analisando imagem via WebGPU (SmolVLM)...", 70);

    const img = await RawImage.fromBlob(file);
    const proc = processor as {
      apply_chat_template: (
        msgs: Array<{ role: string; content: Array<{ type: string; text?: string }> }>,
        opts: { add_generation_prompt: boolean }
      ) => string;
      (text: string, images: unknown[]): Promise<Record<string, unknown>>;
      batch_decode: (ids: unknown, opts: { skip_special_tokens: boolean }) => string[];
    };

    const messages = [
      {
        role: "user",
        content: [
          { type: "image" },
          { type: "text", text: instruction },
        ],
      },
    ];

    const promptText = proc.apply_chat_template(messages, {
      add_generation_prompt: true,
    });
    const inputs = await proc(promptText, [img]);

    const genModel = model as {
      generate: (opts: Record<string, unknown>) => Promise<{
        slice?: (a: null, b: [number, null]) => unknown;
        dims?: number[];
      }>;
    };

    const outputIds = await genModel.generate({
      ...inputs,
      max_new_tokens: maxNewTokens,
      do_sample: false,
    });

    const decoded =
      proc.batch_decode(outputIds, {
        skip_special_tokens: true,
      })[0] ?? "";

    return decoded.split(/Assistant:/i).pop()?.trim() || decoded.trim() || null;
  } catch {
    return null;
  }
}

export async function runBrowserVlmClient(
  file: Blob,
  onProgress?: ProgressCallback
): Promise<VlmScanOutput | null> {
  const raw = await runBrowserVlmPrompt(
    file,
    "Identify this physical video game, console, or controller. Reply concisely in 1 line as: Title | Platform | Type (game/console/accessory).",
    64,
    onProgress
  );
  if (!raw) return null;
  const line = raw.split(/\n/).pop()?.trim() || raw;
  const parts = line.split("|").map((p) => p.trim());
  const rawType = (parts[2] ?? "").toLowerCase();
  const itemType: "game" | "console" | "accessory" = rawType.includes("console")
    ? "console"
    : rawType.includes("accessor") || rawType.includes("control")
    ? "accessory"
    : "game";

  return {
    rawText: line,
    titleGuess: parts[0] && parts[0].length >= 2 ? parts[0] : null,
    platformGuess: parts[1] && parts[1].length >= 2 ? parts[1] : null,
    itemType,
  };
}

export async function runBrowserVlmBatchClient(
  file: Blob,
  onProgress?: ProgressCallback
): Promise<string | null> {
  return runBrowserVlmPrompt(
    file,
    "List every distinct physical video game title visible in this image (front covers or shelf spines), one game per line as: Title | Platform",
    140,
    onProgress
  );
}
