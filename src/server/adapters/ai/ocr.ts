import path from "node:path";
import { createRequire } from "node:module";
import sharp from "sharp";
import type { Worker } from "tesseract.js";
import type { Line, Side } from "@/lib/card-parse";
import { env } from "../../env";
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
    const langPath = path.join(path.dirname(createRequire(import.meta.url).resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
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

export const ocr = (): OcrAdapter => (env().OCR_PROVIDER === "google_vision" ? googleVision : localOcr);
