"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { call, messageOf } from "./client";
import { Field } from "./ui";

/** Phone photos are often over the upload limit, so big ones are scaled in the browser first. */
export async function shrink(f: File): Promise<File> {
  if (f.size < 2_000_000 || !/^image\/(jpeg|png|webp)$/.test(f.type)) return f;
  const bmp = await createImageBitmap(f, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) return f;
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const cv = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  cv.getContext("2d")!.drawImage(bmp, 0, 0, cv.width, cv.height);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/jpeg", 0.9));
  return blob ? new File([blob], f.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : f;
}
function Pick({ label, file, set, required }: { label: string; file: File | null; set: (f: File | null) => void; required?: boolean }) {
  const [src, setSrc] = useState("");
  return (
    <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) { set(f); setSrc(URL.createObjectURL(f)); } }}>
      <Field label={label}><input type="file" accept="image/*" required={required && !file} onChange={(e) => { const f = e.target.files?.[0] ?? null; set(f); setSrc(f ? URL.createObjectURL(f) : ""); }} /></Field>
      {src && file && <img className="shot" src={src} alt={`${label} preview`} />}
    </div>
  );
}
export function ScanUploader({ bulk }: { bulk: boolean }) {
  const router = useRouter();
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [state, set] = useState<{ busy?: string; error?: string }>({});
  const [many, setMany] = useState(false);
  const [done, setDone] = useState<{ name: string; error?: string }[]>([]);
  const send = async (f: File, b: File | null, note: string, event: string) => {
    const d = new FormData();
    d.set("front", await shrink(f));
    if (b) d.set("back", await shrink(b));
    d.set("note", note);
    d.set("event", event);
    return call<{ id: string }>("POST", "scans", d);
  };
  return (
    <form className="card stack" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const [note, event] = [String(f.get("note") ?? ""), String(f.get("event") ?? "")];
      set({ busy: "Uploading…" });
      if (many) {
        const files = f.getAll("many") as File[];
        const out: typeof done = [];
        for (const [i, x] of files.entries()) {
          set({ busy: `Uploading ${i + 1} of ${files.length}…` });
          out.push(await send(x, null, note, event).then(() => ({ name: x.name }), (err) => ({ name: x.name, error: messageOf(err) })));
          setDone([...out]);
        }
        set({});
        router.refresh();
        return;
      }
      await send(front!, back, note, event).then((r) => router.push(`/scans/${r.id}`), (err) => set({ error: messageOf(err) }));
    }}>
      <div className="row between"><h2>Scan a card</h2>{bulk && <button type="button" className="btn sm" onClick={() => setMany(!many)}>{many ? "Scan one card" : "Scan several cards"}</button>}</div>
      {many ? <Field label="Card photos" hint="One photo per card, front side only."><input type="file" name="many" accept="image/*" multiple required /></Field> : <div className="half"><Pick label="Front" file={front} set={setFront} required /><Pick label="Back (optional)" file={back} set={setBack} /></div>}
      <div className="fields"><Field label="Where you met"><input name="event" placeholder="Event or place" maxLength={200} /></Field><Field label="Note"><input name="note" placeholder="What did you talk about?" maxLength={5000} /></Field></div>
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
      {done.length > 0 && <ul className="small" role="status">{done.map((d, i) => <li key={i}>{d.name}: {d.error ?? "uploaded"}</li>)}</ul>}
      <div className="row"><button className="btn primary" disabled={Boolean(state.busy)}>{state.busy ?? "Read card"}</button></div>
    </form>
  );
}

export function ScanCard({ src, alt }: { src: string; alt: string }) {
  const [gone, setGone] = useState(false);
  return gone ? <p className="soft">This photo is no longer stored.</p> : <Link href={src} target="_blank"><img className="shot" src={src} alt={alt} onError={() => setGone(true)} /></Link>;
}
