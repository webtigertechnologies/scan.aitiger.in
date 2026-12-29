/** Identifies a file from its bytes. The name and the declared type are never trusted. */
export function sniff(b: Uint8Array): { mime: string; ext: string } | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (ascii(1, 4) === "PNG" && b[0] === 0x89) return { mime: "image/png", ext: "png" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  if (ascii(0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (ascii(0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  if (ascii(0, 3) === "ID3" || (b[0] === 0xff && (b[1]! & 0xe6) === 0xe2)) return { mime: "audio/mpeg", ext: "mp3" };
  if (b[0] === 0xff && (b[1]! & 0xf6) === 0xf0) return { mime: "audio/aac", ext: "aac" };
  if (ascii(0, 5) === "#!AMR") return { mime: "audio/amr", ext: "amr" };
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (brand.startsWith("M4A")) return { mime: "audio/mp4", ext: "m4a" };
    if (/^(isom|iso2|mp4|avc1|3gp)/.test(brand)) return { mime: "video/mp4", ext: "mp4" };
    return null;
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: "audio/webm", ext: "webm" };
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4) {
    const head = Buffer.from(b.subarray(0, 4000)).toString("latin1") + Buffer.from(b.subarray(-8000)).toString("latin1");
    if (head.includes("word/")) return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" };
    if (head.includes("xl/")) return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" };
    if (head.includes("ppt/")) return { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: "pptx" };
  }
  return null;
}
