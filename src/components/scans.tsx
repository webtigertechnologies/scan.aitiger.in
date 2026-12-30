"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, call, messageOf } from "./client";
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
type Same = { scanId: string; contactId: string | null };
export function ScanUploader({ bulk, bothSides, event: tagged }: { bulk: boolean; bothSides: boolean; event: string }) {
  const router = useRouter();
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [state, set] = useState<{ busy?: string; error?: string; same?: Same }>({});
  const [showBack, setShowBack] = useState(bothSides);
  const [oneSided, setOneSided] = useState(false);
  const [many, setMany] = useState(false);
  const [done, setDone] = useState<{ name: string; error?: string }[]>([]);
  const send = async (f: File, b: File | null, note: string, event: string, again = false) => {
    const d = new FormData();
    if (again) d.set("again", "1");
    d.set("front", await shrink(f));
    if (b) d.set("back", await shrink(b));
    d.set("note", note);
    d.set("event", event);
    return call<{ id: string }>("POST", "scans", d);
  };
  return (
    <form className="card stack" onSubmit={async (e) => {
      e.preventDefault();
      const again = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "again";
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
      await send(front!, showBack && !oneSided ? back : null, note, event, again).then((r) => router.push(`/scans/${r.id}`), (err) => set({ error: messageOf(err), same: err instanceof ApiError && err.code === "already_scanned" ? (err.details as Same) : undefined }));
    }}>
      <div className="row between"><h2>Scan a card</h2>{bulk && <button type="button" className="btn sm" onClick={() => setMany(!many)}>{many ? "Scan one card" : "Scan several cards"}</button>}</div>
      {many ? <Field label="Card photos" hint="One photo per card, front side only."><input type="file" name="many" accept="image/*" multiple required /></Field> : <div className="half"><Pick label="Front" file={front} set={setFront} required />{showBack && !oneSided && <Pick label={bothSides ? "Back" : "Back (optional)"} file={back} set={setBack} required={bothSides} />}{!showBack && <div><button type="button" className="btn sm" onClick={() => setShowBack(true)}>Add the back side</button></div>}</div>}
      {bothSides && !many && <label className="check"><input type="checkbox" checked={oneSided} onChange={(e) => setOneSided(e.target.checked)} /><span>This card has nothing on the back</span></label>}
      <div className="fields"><Field label="Where you met" hint={tagged ? <>From your <Link href="/settings/event">event tag</Link>.</> : undefined}><input name="event" defaultValue={tagged} placeholder="Event or place" maxLength={200} /></Field><Field label="Note"><input name="note" placeholder="What did you talk about?" maxLength={5000} /></Field></div>
      {state.same ? <div className="note warn row between" role="alert"><span>{state.error} It was not counted again.</span><span className="row"><Link className="btn sm" href={state.same.contactId ? `/contacts/${state.same.contactId}` : `/scans/${state.same.scanId}`}>Open it</Link><button className="btn sm" value="again" disabled={Boolean(state.busy)}>Scan it anyway</button></span></div> : state.error && <p className="note bad" role="alert">{state.error}</p>}
      {done.length > 0 && <ul className="small" role="status">{done.map((d, i) => <li key={i}>{d.name}: {d.error ?? "uploaded"}</li>)}</ul>}
      <div className="row"><button className="btn primary" disabled={Boolean(state.busy)}>{state.busy ?? "Read card"}</button></div>
    </form>
  );
}

export function ScanCard({ src, alt }: { src: string; alt: string }) {
  const [gone, setGone] = useState(false);
  return gone ? <p className="soft">This photo is no longer stored.</p> : <Link href={src} target="_blank"><img className="shot" src={src} alt={alt} onError={() => setGone(true)} /></Link>;
}
