"use client";
import { type FormEvent, type ReactNode, useState, useSyncExternalStore } from "react";
import { call, formJson, messageOf } from "./client";
import { Field } from "./ui";

/** Counts which button was pressed, without saying who pressed it. The link itself is never delayed. */
export function CardClicks({ slug, children }: { slug: string; children: ReactNode }) {
  return (
    <div onClickCapture={(e) => {
      const a = (e.target as Element).closest("a");
      const name = a?.closest("[data-click]")?.getAttribute("data-click");
      if (name) navigator.sendBeacon(`/api/v1/public/profiles/${slug}/click`, new Blob([JSON.stringify({ name })], { type: "application/json" }));
    }}>{children}</div>
  );
}

const key = (slug: string) => `asked:${slug}`;
const never = () => () => undefined;
/** Asks who is looking. The card stays readable either way, and the answer is remembered on this device. */
export function VisitorForm({ slug, owner }: { slug: string; owner: string }) {
  const asked = useSyncExternalStore(never, () => { try { return localStorage.getItem(key(slug)) !== null; } catch { return false; } }, () => true);
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: boolean; closed?: boolean }>({});
  const remember = () => { try { localStorage.setItem(key(slug), "1"); } catch { /* private browsing: it asks again next time */ } };
  if (s.ok) return <p className="note good" role="status">Thank you. {owner} can now save your number too.</p>;
  if (asked || s.closed) return null;
  async function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (s.busy) return;
    const body = { ...formJson(e.currentTarget), kind: "visitor" };
    set({ busy: true });
    await call("POST", `public/profiles/${slug}/inquiry`, body).then(() => { remember(); set({ ok: true }); }, (x) => set({ error: messageOf(x) }));
  }
  return (
    <form className="card stack" onSubmit={go} aria-label="Share your details">
      <div className="stack-s"><h2>Swap contacts with {owner}</h2><p className="small soft">Leave your name and number so {owner} can reach you too. You can also just look at the card.</p></div>
      <Field label="Your name"><input name="name" autoComplete="name" maxLength={100} required /></Field>
      <Field label="Mobile number"><input name="phone" type="tel" autoComplete="tel" maxLength={40} required /></Field>
      <Field label="Email (optional)"><input name="email" type="email" autoComplete="email" /></Field>
      <div className="sr" aria-hidden="true"><input name="leave_empty" tabIndex={-1} autoComplete="off" /></div>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      <div className="row"><button className="btn primary" disabled={s.busy}>{s.busy ? "Sending…" : "Share my details"}</button><button type="button" className="btn" onClick={() => { remember(); set({ closed: true }); }}>Not now</button></div>
    </form>
  );
}
