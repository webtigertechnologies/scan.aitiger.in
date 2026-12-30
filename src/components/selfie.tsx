"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FRAME_STYLES, type Frame, type FrameStyle } from "@/lib/prefs";
import { call, messageOf } from "./client";
import { Field } from "./ui";

const [W, H] = [1080, 1350];
const load = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("The picture could not be opened. Choose a JPG, PNG or WebP photo.")); i.src = src; });
/** Black or white, whichever reads better on the colour. */
const inkOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.18 ? "#14242b" : "#ffffff";
};
function line(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, max: number, weight: number) {
  const family = getComputedStyle(document.body).fontFamily;
  let s = size;
  do g.font = `${weight} ${s}px ${family}`; while (g.measureText(text).width > max && (s -= 2) > 18);
  g.fillText(text, x, y, max);
}
function person(g: CanvasRenderingContext2D) {
  g.fillStyle = "#cfdcdf"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#93abb1";
  for (const [x, y, k] of [[400, 520, 1], [700, 590, 0.9]] as const) { g.beginPath(); g.arc(x, y, 130 * k, 0, 7); g.fill(); g.beginPath(); g.ellipse(x, y + 480 * k, 250 * k, 320 * k, 0, 0, 7); g.fill(); }
}
export async function drawSelfie(cv: HTMLCanvasElement, f: Frame, photo: string | null) {
  // Drawn aside first, so a slow picture never leaves a half-finished one on screen.
  const off = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const g = off.getContext("2d")!;
  if (photo) {
    const i = await load(photo);
    const k = Math.max(W / i.naturalWidth, H / i.naturalHeight);
    g.drawImage(i, (W - i.naturalWidth * k) / 2, (H - i.naturalHeight * k) / 2, i.naturalWidth * k, i.naturalHeight * k);
  } else person(g);
  const ink = inkOn(f.color);
  const [a, b] = [f.line1.trim(), f.line2.trim()];
  if (f.style === "band") {
    const h = b ? 230 : 170;
    g.fillStyle = f.color; g.fillRect(0, H - h, W, h);
    g.fillStyle = ink; if (a) line(g, a, 60, H - h + 96, 66, W - 120, 700); if (b) line(g, b, 60, H - 56, 42, W - 120, 500);
  } else if (f.style === "border") {
    const t = 44;
    g.fillStyle = f.color; g.fillRect(0, 0, W, t); g.fillRect(0, 0, t, H); g.fillRect(W - t, 0, t, H); g.fillRect(0, H - 150, W, 150);
    g.fillStyle = ink; g.textAlign = "center"; line(g, [a, b].filter(Boolean).join("  |  "), W / 2, H - 56, 50, W - 160, 650);
  } else if (f.style === "ticket" && (a || b)) {
    // The cut corner of a business card.
    const [x, y, w, h, c] = [60, H - 290, 780, 230, 46];
    g.fillStyle = "#ffffff"; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w - c, y); g.lineTo(x + w, y + c); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.fill();
    g.fillStyle = f.color; g.fillRect(x, y, 18, h);
    g.fillStyle = "#14242b"; if (a) line(g, a, x + 56, y + (b ? 100 : 136), 60, w - 130, 700); if (b) { g.fillStyle = "#52656e"; line(g, b, x + 56, y + 172, 40, w - 100, 500); }
  } else if (f.style === "own" && f.imageId) g.drawImage(await load(`/api/v1/attachments/${f.imageId}`), 0, 0, W, H);
  cv.width = W; cv.height = H;
  cv.getContext("2d")!.drawImage(off, 0, 0);
}
/** Draws again whenever the frame or photo changes. A slower, older drawing never replaces a newer one. */
function useDrawing(f: Frame, photo: string | null) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const next = document.createElement("canvas");
    void drawSelfie(next, f, photo).then(() => { if (!live || !ref.current) return; Object.assign(ref.current, { width: W, height: H }); ref.current.getContext("2d")!.drawImage(next, 0, 0); setError(""); }, (e) => live && setError(messageOf(e)));
    return () => { live = false; };
  }, [f, photo]);
  return { ref, error };
}

export function FrameEditor({ start }: { start: Frame }) {
  const router = useRouter();
  const [f, setF] = useState(start);
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: boolean }>({});
  const { ref, error } = useDrawing(f, null);
  const change = (c: Partial<Frame>) => { setF({ ...f, ...c }); set({}); };
  const save = async () => { set({ busy: true }); await call("PUT", "me/frame", { ...f, imageId: undefined }).then(() => { set({ ok: true }); router.refresh(); }, (e) => set({ error: messageOf(e) })); };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    set({ busy: true });
    const d = new FormData();
    d.set("file", file);
    await call<{ id: string }>("POST", "me/frame/image", d).then((r) => { setF({ ...f, style: "own", imageId: r.id }); set({ ok: true }); router.refresh(); }, (e) => set({ error: messageOf(e) }));
  };
  const words = f.style !== "none" && f.style !== "own";
  return (
    <div className="half two">
      <form className="card stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <fieldset className="choices"><legend>Frame</legend>{(Object.keys(FRAME_STYLES) as FrameStyle[]).map((k) => <label key={k} className="check"><input type="radio" name="style" checked={f.style === k} disabled={k === "own" && !f.imageId} onChange={() => change({ style: k })} /><span>{FRAME_STYLES[k]}{k === "own" && !f.imageId && <span className="small soft"> (upload it below first)</span>}</span></label>)}</fieldset>
        {words && <><Field label="First line"><input value={f.line1} maxLength={60} placeholder="Your name or company" onChange={(e) => change({ line1: e.target.value })} /></Field><Field label="Second line"><input value={f.line2} maxLength={60} placeholder="Event, website or phone" onChange={(e) => change({ line2: e.target.value })} /></Field><Field label="Colour"><input type="color" value={f.color} onChange={(e) => change({ color: e.target.value })} style={{ width: 80, padding: 4 }} /></Field></>}
        <Field label="Your own frame picture" hint="A PNG with a see-through middle, 1080 by 1350 pixels. It is laid over the photo."><input type="file" accept="image/png,image/webp" onChange={(e) => upload(e.target.files?.[0])} /></Field>
        {s.error && <p className="note bad" role="alert">{s.error}</p>}
        {s.ok && <p className="note good" role="status">Saved.</p>}
        <div className="row"><button className="btn primary" disabled={s.busy}>{s.busy ? "Saving…" : "Save frame"}</button></div>
      </form>
      <div className="card stack"><h2>Preview</h2><canvas ref={ref} className="selfie" role="img" aria-label="Preview of your selfie frame" />{error && <p className="note bad">{error}</p>}</div>
    </div>
  );
}

export function SelfieMaker({ contactId, name, frame }: { contactId: string; name: string; frame: Frame }) {
  const router = useRouter();
  const [photo, setPhoto] = useState<string | null>(null);
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  const { ref, error } = useDrawing(frame, photo);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);
  const file = () => new Promise<File>((ok, no) => ref.current!.toBlob((b) => (b ? ok(new File([b], `Selfie with ${name}.jpg`, { type: "image/jpeg" })) : no(new Error("The photo could not be made."))), "image/jpeg", 0.9));
  const run = async (what: (f: File) => Promise<string | void>) => { set({ busy: true }); await file().then(what).then((ok) => set(ok ? { ok } : {}), (e) => set((e as Error).name === "AbortError" ? {} : { error: messageOf(e) })); };
  return (
    <div className="stack">
      <Field label="Photo" hint="On a phone this opens the camera."><input type="file" accept="image/*" capture="user" onChange={(e) => { const f = e.target.files?.[0]; set({}); setPhoto(f ? URL.createObjectURL(f) : null); }} /></Field>
      <canvas ref={ref} className="selfie" hidden={!photo} role="img" aria-label={`Selfie with ${name}`} />
      {(error || s.error) && <p className="note bad" role="alert">{error || s.error}</p>}
      {s.ok && <p className="note good" role="status">{s.ok}</p>}
      {photo && !error && (
        <div className="row">
          <button type="button" className="btn primary" disabled={s.busy} onClick={() => run(async (f) => { const d = new FormData(); d.set("file", f); await call("POST", `contacts/${contactId}/attachments`, d); router.refresh(); return `Saved with ${name}.`; })}>Save with this contact</button>
          <button type="button" className="btn" disabled={s.busy} onClick={() => run(async (f) => { if (navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }); const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(f), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); return "Downloaded. Send it from your photos."; })}>Share or download</button>
        </div>
      )}
      <p className="small soft">The photo stays on this device until you save or share it. <a href="/settings/selfie">Change the frame</a></p>
    </div>
  );
}
