"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { ActionForm, call, formJson, messageOf } from "./client";
import { shrink } from "./scans";
import { Field } from "./ui";

type Phones = { phones: { id: string; number: string; name: string | null; ready: boolean }[] };

/** Two steps: the access, then a choice of the account's numbers. */
export function CardNumberForm({ wabaId, savedFor, needSecret }: { wabaId?: string; savedFor: string[]; needSecret: boolean }) {
  const [id, setId] = useState(wabaId ?? "");
  const [access, setAccess] = useState<Record<string, unknown> | null>(null);
  const [found, setFound] = useState<Phones["phones"]>([]);
  const [pick, setPick] = useState("");
  const [s, set] = useState<{ busy?: boolean; error?: string }>({});
  const known = savedFor.includes(id.trim());
  async function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (s.busy) return;
    const f = formJson(e.currentTarget);
    set({ busy: true });
    try {
      const r = await call<Phones>("POST", "platform/apps/cards/check", f);
      if (!r.phones.length) return set({ error: "Meta answered, but this account has no phone number. Add one in WhatsApp Manager and try again." });
      setAccess(f); setFound(r.phones); setPick(r.phones[0]!.id); set({});
    } catch (x) {
      set({ error: messageOf(x) });
    }
  }
  if (access) {
    const ready = found.find((p) => p.id === pick)?.ready;
    return (
      <ActionForm to="platform/apps/cards" method="PUT" submit="Use this number" busy="Setting it up at Meta…" extra={access} onDone={() => setAccess(null)}>
        <p className="note good">Meta accepted the access. Choose the number that customers send their cards to.</p>
        <Field label="Number"><select name="phoneNumberId" value={pick} onChange={(e) => setPick(e.target.value)}>{found.map((p) => <option key={p.id} value={p.id}>{p.number}{p.name ? `, ${p.name}` : ""}{p.ready ? "" : " (will be switched on)"}</option>)}</select></Field>
        {!ready && <Field label="Two-step PIN" hint="Only if this number already has one."><input name="pin" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="off" /></Field>}
      </ActionForm>
    );
  }
  const kept = "Leave empty to use the saved one.";
  return (
    <form className="stack" onSubmit={check}>
      <Field label="WhatsApp Business Account ID" hint="In Meta Business settings, under Accounts, WhatsApp accounts."><input name="wabaId" inputMode="numeric" autoComplete="off" value={id} onChange={(e) => setId(e.target.value)} required /></Field>
      <Field label="Permanent access token" hint={known ? kept : "From a system user in Meta Business settings, with the permissions whatsapp_business_messaging and whatsapp_business_management."}><input name="token" type="password" autoComplete="off" required={!known} placeholder={known ? "Saved" : undefined} /></Field>
      <Field label="App secret" hint={!needSecret ? "Leave empty to use the saved one." : "In your Meta app, under App settings, Basic. It proves that a message really comes from Meta."}><input name="appSecret" type="password" autoComplete="off" required={needSecret} placeholder={needSecret ? undefined : "Saved"} /></Field>
      <p className="small soft">Both are stored encrypted and never shown again.</p>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      <div><button className="btn primary" disabled={s.busy}>{s.busy ? "Asking Meta…" : "Check with Meta"}</button></div>
    </form>
  );
}

export function VisionForm({ endpoint }: { endpoint?: string }) {
  const [url, setUrl] = useState(endpoint ?? "");
  const saved = Boolean(endpoint) && url.trim().replace(/\/$/, "") === endpoint;
  return (
    <ActionForm to="platform/apps/vision" method="PUT" submit="Save" busy="Checking with Azure…" done="Saved. Azure read a test picture, and new cards are read by it from now on.">
      <Field label="Endpoint" hint="Looks like https://your-name.cognitiveservices.azure.com/"><input name="endpoint" type="url" value={url} onChange={(e) => setUrl(e.target.value)} required autoComplete="off" /></Field>
      <Field label="API key" hint={saved ? "Leave empty to keep the saved one." : "KEY 1 or KEY 2. Stored encrypted and never shown again."}><input name="key" type="password" autoComplete="off" required={!saved} placeholder={saved ? "Saved" : undefined} /></Field>
    </ActionForm>
  );
}

type Result = { by: string; problem: string | null; rows: [string, string][]; issues: string[] };
export function TryCard() {
  const router = useRouter();
  const [s, set] = useState<{ busy?: boolean; error?: string; r?: Result }>({});
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget).get("file") as File;
      if (s.busy) return;
      set({ busy: true });
      try {
        const d = new FormData();
        d.set("file", await shrink(f));
        set({ r: await call<Result>("POST", "platform/cards/try", d) });
        router.refresh();
      } catch (x) {
        set({ error: messageOf(x) });
      }
    }}>
      <Field label="Photo of a visiting card"><input type="file" name="file" accept="image/*" required /></Field>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      {s.r && <div className="stack" role="status"><p className="small soft">Read by {s.r.by}.</p>{s.r.problem && <p className="note warn">Azure did not answer, so this server read the card itself. {s.r.problem}</p>}<dl className="facts">{s.r.rows.map(([k, v]) => <div key={k} style={{ display: "contents" }}><dt>{k}</dt><dd>{v || <span className="soft">Not found</span>}</dd></div>)}</dl>{s.r.issues.length > 0 && <div className="note warn"><ul style={{ margin: 0, paddingLeft: 18 }}>{s.r.issues.map((i) => <li key={i}>{i}</li>)}</ul></div>}</div>}
      <div><button className="btn" disabled={s.busy}>{s.busy ? "Reading…" : "Read this card"}</button></div>
    </form>
  );
}

/** Opens WhatsApp with a code in the message, which proves that the phone belongs to this person. */
export function LinkCardPhone() {
  const [s, set] = useState<{ busy?: boolean; error?: string; url?: string }>({});
  if (s.url) return <div className="stack-s"><p>Open this on the phone you want to link, and press send in WhatsApp. It works for 10 minutes.</p><div className="row"><a className="btn primary" href={s.url} target="_blank" rel="noreferrer">Open WhatsApp</a></div><p className="small soft">On another phone, send this message to the number above: <code>{decodeURIComponent(s.url.split("text=")[1]!)}</code></p></div>;
  return (
    <div className="stack-s">
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      <div><button type="button" className="btn" disabled={s.busy} onClick={() => { set({ busy: true }); call<{ url: string }>("POST", "me/card-inbox/link").then((r) => set({ url: r.url }), (e) => set({ error: messageOf(e) })); }}>Link another WhatsApp number</button></div>
    </div>
  );
}
