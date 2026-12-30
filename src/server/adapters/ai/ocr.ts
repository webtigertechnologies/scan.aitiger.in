import path from "node:path";
import sharp from "sharp";
import type { Worker } from "tesseract.js";
import type { Line, Side } from "@/lib/card-parse";
import { env } from "../../env";
import type { VisionApp } from "../../apps";
import { notConfigured } from "../../errors";

export interface OcrAdapter {
  name: string;
  read(image: Buffer, side: Side): Promise<Line[]>;
}

/** Straightens, resizes and drops metadata such as GPS position. */
export const prepareImage = (image: Buffer) => sharp(image, { limitInputPixels: 60_000_000 }).rotate().resize({ width: 2000, height: 2000, fit: "inside" }).flatten({ background: "#fff" });

let worker: Promise<Worker> | undefined;
async function tesseract() {
  worker ??= (async () => {
    const { createWorker } = await import("tesseract.js");
    // The web app is bundled, so the package cannot be looked up from this file. Both processes start in the app's folder.
    const langPath = path.join(/* turbopackIgnore: true */ process.cwd(), "node_modules/@tesseract.js-data/eng/4.0.0_best_int");
    return createWorker("eng", 1, { langPath, cacheMethod: "none", gzip: true });
  })();
  worker.catch(() => (worker = undefined));
  return worker;
}

/** Runs on this server with bundled English data, so it needs no account and sends nothing out. */
export const localOcr: OcrAdapter = {
  name: "Local OCR",
  async read(image, side) {
    const w = await tesseract();
    const png = await prepareImage(image).greyscale().normalise().png().toBuffer();
    const { data } = await w.recognize(png, {}, { blocks: true });
    return (data.blocks ?? [])
      .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
      .map((l) => ({ text: l.text.trim(), confidence: l.confidence / 100, side, height: l.bbox.y1 - l.bbox.y0 }))
      .filter((l) => l.text.length > 1);
  },
};

const googleVision: OcrAdapter = {
  name: "Google Cloud Vision",
  async read(image, side) {
    const key = env().OCR_API_KEY;
    if (!key) throw notConfigured("OCR_API_KEY is not set.");
    const jpg = await prepareImage(image).jpeg({ quality: 90 }).toBuffer();
    const r = await fetch("https://vision.googleapis.com/v1/images:annotate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ requests: [{ image: { content: jpg.toString("base64") }, features: [{ type: "DOCUMENT_TEXT_DETECTION" }] }] }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new Error(`Google Vision answered ${r.status}`);
    const res = ((await r.json()) as VisionReply).responses[0];
    if (res?.error) throw new Error(`Google Vision: ${res.error.message}`);
    const out: Line[] = [];
    for (const block of res?.fullTextAnnotation?.pages.flatMap((p) => p.blocks) ?? []) {
      for (const para of block.paragraphs) {
        let text = "";
        const conf: number[] = [];
        const flush = () => {
          if (text.trim()) out.push({ text: text.trim(), confidence: conf.reduce((a, b) => a + b, 0) / conf.length, side });
          text = "";
          conf.length = 0;
        };
        for (const w of para.words) {
          for (const s of w.symbols) {
            text += s.text;
            const br = s.property?.detectedBreak?.type;
            if (br === "SPACE" || br === "SURE_SPACE") text += " ";
            conf.push(s.confidence ?? w.confidence ?? 0.9);
            if (br === "LINE_BREAK" || br === "EOL_SURE_SPACE") flush();
          }
        }
        flush();
      }
    }
    return out;
  },
};
type VisionReply = {
  responses: {
    error?: { message: string };
    fullTextAnnotation?: { pages: { blocks: { paragraphs: { words: { confidence?: number; symbols: { text: string; confidence?: number; property?: { detectedBreak?: { type: string } } }[] }[] }[] }[] }[] };
  }[];
};

// ───────── Azure Vision ─────────

export class VisionError extends Error {
  name = "VisionError";
  constructor(public status: number, message: string) {
    super(message);
  }
  /** Waiting may help. Anything else needs an administrator. */
  get transient() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
  get refused() {
    return this.status === 401 || this.status === 403;
  }
}

async function azure(a: Pick<VisionApp, "endpoint" | "key">, method: string, path: string, body?: Buffer) {
  const test = env().TEST_PROVIDER_BASE_URL;
  const base = test ? `${test}/${new URL(a.endpoint).hostname}` : a.endpoint;
  const r = await fetch(`${base}/${path}`, {
    method,
    headers: { "ocp-apim-subscription-key": a.key, ...(body ? { "content-type": "application/octet-stream" } : {}) },
    body: body ? new Uint8Array(body) : undefined,
    signal: AbortSignal.timeout(30_000),
    redirect: "error",
  }).catch(() => {
    throw new VisionError(0, "Azure could not be reached.");
  });
  const data = (await r.json().catch(() => null)) as ({ error?: { message?: string } } & Record<string, unknown>) | null;
  if (!r.ok) throw new VisionError(r.status, data?.error?.message ?? `Azure answered ${r.status}.`);
  return { data, headers: r.headers };
}

type AzureWord = { text: string; confidence: number };
const lineOf = (side: Side, text: string, words: AzureWord[], ys: number[]): Line => ({ text: text.trim(), confidence: words.length ? words.reduce((n, w) => n + w.confidence, 0) / words.length : 0.9, side, height: ys.length ? Math.max(...ys) - Math.min(...ys) : undefined });

/** Image Analysis 4.0 answers at once, but not every region has it. Read 3.2 works everywhere and is asked twice. */
export const azureVision = (a: VisionApp): OcrAdapter => ({
  name: "Azure Vision",
  async read(image, side) {
    const jpg = await prepareImage(image).jpeg({ quality: 92 }).toBuffer();
    if (a.api === "4.0") {
      const { data } = await azure(a, "POST", "computervision/imageanalysis:analyze?api-version=2024-02-01&features=read", jpg);
      const r = data as { readResult?: { blocks: { lines: { text: string; boundingPolygon?: { y: number }[]; words?: AzureWord[] }[] }[] } } | null;
      return (r?.readResult?.blocks ?? []).flatMap((b) => b.lines).map((l) => lineOf(side, l.text, l.words ?? [], (l.boundingPolygon ?? []).map((p) => p.y))).filter((l) => l.text.length > 1);
    }
    const { headers } = await azure(a, "POST", "vision/v3.2/read/analyze", jpg);
    // Only the id is taken from the answer, so the key never goes to an address that a reply names.
    const id = /\/analyzeResults\/([\w-]+)/.exec(headers.get("operation-location") ?? "")?.[1];
    if (!id) throw new VisionError(502, "Azure gave no result to wait for.");
    for (let i = 0; i < 30; i++) {
      await new Promise((ok) => setTimeout(ok, i < 5 ? 500 : 1500));
      const r = (await azure(a, "GET", `vision/v3.2/read/analyzeResults/${id}`)).data as { status: string; analyzeResult?: { readResults: { lines: { text: string; boundingBox: number[]; words?: AzureWord[] }[] }[] } } | null;
      if (r?.status === "failed") throw new VisionError(400, "Azure could not read this photo.");
      if (r?.status === "succeeded") return (r.analyzeResult?.readResults ?? []).flatMap((p) => p.lines).map((l) => lineOf(side, l.text, l.words ?? [], l.boundingBox.filter((_, k) => k % 2))).filter((l) => l.text.length > 1);
    }
    throw new VisionError(0, "Azure took too long.");
  },
});

/** Finds the version that this key and region answer, with an empty picture. */
export async function checkVision(a: Pick<VisionApp, "endpoint" | "key">): Promise<VisionApp> {
  const blank = await sharp({ create: { width: 200, height: 120, channels: 3, background: "#fff" } }).png().toBuffer();
  let first: VisionError | undefined;
  for (const api of ["4.0", "3.2"] as const) {
    try {
      await azureVision({ ...a, api }).read(blank, "front");
      return { ...a, api };
    } catch (e) {
      if (!(e instanceof VisionError) || e.refused || e.transient) throw e;
      first ??= e;
    }
  }
  throw first!;
}

export const ocr = (): OcrAdapter => (env().OCR_PROVIDER === "google_vision" ? googleVision : localOcr);
