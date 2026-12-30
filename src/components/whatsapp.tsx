"use client";
import { FacebookMark } from "./brand";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Mapping, type Preview, previewTemplate, resolveValues, type Slot, type TemplateComponent, templateSlots } from "@/lib/templates";
import { VARIABLES, type VarName, type Vars } from "@/lib/variables";
import { ActionForm, call, messageOf } from "./client";
import { Field } from "./ui";

export type Tpl = { id: string; name: string; language: string; category: string; status: string; connectionId: string; components: TemplateComponent[]; unsupported: string | null };
/** Works on plain http too, where randomUUID is missing. */
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
const LABELS = Object.fromEntries(Object.entries(VARIABLES).map(([k, v]) => [k, `[${v}]`])) as Vars;

export function Bubble({ p }: { p: Preview }) {
  return (
    <div className="phone">
      <div className="bubble">
        {p.headerMedia && <span className="badge">{p.headerMedia}</span>}
        {p.header && <strong>{p.header}</strong>}
        <span className="pre">{p.body}</span>
        {p.footer && <span className="small soft">{p.footer}</span>}
        {p.buttons.map((b, i) => <span key={i} style={{ borderTop: "1px solid var(--line)", paddingTop: 7, textAlign: "center", color: "var(--info)" }}>{b}</span>)}
      </div>
    </div>
  );
}

function SlotInput({ slot, m, set, free }: { slot: Slot; m: Mapping; set: (m: Mapping) => void; free?: boolean }) {
  const v = m[slot.key];
  const [busy, setBusy] = useState("");
  const put = (x: Mapping[string] | undefined) => { const n = { ...m }; if (x) n[slot.key] = x; else delete n[slot.key]; set(n); };
  if (slot.kind !== "text") {
    return (
      <Field label={slot.label} hint={busy || (v ? "File added." : "This file is sent with the message.")}>
        <input type="file" accept={slot.kind === "document" ? undefined : `${slot.kind}/*`} onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setBusy("Uploading…"); const d = new FormData(); d.set("file", f); await call<{ id: string }>("POST", "attachments", d).then((r) => { put({ attachmentId: r.id }); setBusy(""); }, (x) => setBusy(messageOf(x))); }} />
      </Field>
    );
  }
  const isVar = v && "var" in v;
  if (free) return <Field label={slot.label}><input value={v && "text" in v ? v.text : ""} onChange={(e) => put(e.target.value ? { text: e.target.value } : undefined)} /></Field>;
  return (
    <div className="fields">
      <Field label={slot.label}><select value={isVar ? v.var : "text"} onChange={(e) => put(e.target.value === "text" ? { text: "" } : { var: e.target.value as VarName })}><option value="text">Fixed text</option>{Object.entries(VARIABLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      {!isVar && <Field label="Text"><input value={v && "text" in v ? v.text : ""} onChange={(e) => put({ text: e.target.value })} /></Field>}
    </div>
  );
}

/** Pick a template, fill its placeholders and see the result. `free` limits values to typed text. */
export function TemplateFields({ templates, value, set, vars = LABELS, free }: { templates: Tpl[]; value: { id: string; mapping: Mapping }; set: (v: { id: string; mapping: Mapping }) => void; vars?: Vars; free?: boolean }) {
  const t = templates.find((x) => x.id === value.id);
  const slots = useMemo(() => (t ? templateSlots(t.components) : []), [t]);
  const { values, missing } = resolveValues(slots, value.mapping, vars);
  return (
    <div className="stack">
      <Field label="Template"><select value={value.id} onChange={(e) => set({ id: e.target.value, mapping: {} })} required><option value="">Choose a template</option>{templates.map((x) => <option key={x.id} value={x.id} disabled={Boolean(x.unsupported)}>{x.name} ({x.language}){x.unsupported ? ", not supported here" : ""}</option>)}</select></Field>
      {slots.map((s) => <SlotInput key={s.key} slot={s} m={value.mapping} set={(mapping) => set({ ...value, mapping })} free={free} />)}
      {t && <Bubble p={previewTemplate(t.components, values)} />}
      {t && missing.length > 0 && <p className="small" style={{ color: "var(--warn)" }}>Still empty: {missing.map((x) => x.label).join(", ")}</p>}
    </div>
  );
}
export const isComplete = (templates: Tpl[], v: { id: string; mapping: Mapping }, vars: Vars = LABELS) => {
  const t = templates.find((x) => x.id === v.id);
  return Boolean(t) && resolveValues(templateSlots(t!.components), v.mapping, vars).missing.length === 0;
};

export function Composer({ id, open, blocked, templates, vars }: { id: string; open: boolean; blocked: string | null; templates: Tpl[]; vars: Vars }) {
  const router = useRouter();
  const [mode, setMode] = useState<"text" | "template" | "note">(open ? "text" : "template");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [tpl, setTpl] = useState<{ id: string; mapping: Mapping }>({ id: "", mapping: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One key per composed message, so pressing twice or retrying after a lost connection sends once.
  const key = useRef("");
  const run = async (f: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await f(); key.current = ""; router.refresh(); } catch (e) { setError(messageOf(e)); }
    setBusy(false);
  };
  const post = (body: object) => { key.current ||= newKey(); return call("POST", `conversations/${id}/messages`, { key: key.current, ...body }); };
  const send = () => run(async () => {
    if (file) {
      const d = new FormData();
      d.set("file", file);
      const a = await call<{ id: string }>("POST", "attachments", d);
      await post({ type: "media", attachmentId: a.id, caption: text });
      setFile(null);
    } else await post({ type: "text", text });
    setText("");
  });
  const tab = (m: typeof mode, label: string) => <button type="button" className="btn sm" aria-pressed={mode === m} style={mode === m ? { borderColor: "var(--brand)", background: "var(--tint)" } : undefined} onClick={() => setMode(m)}>{label}</button>;
  return (
    <div className="composer stack-s" style={{ maxHeight: 420, overflowY: "auto" }}>
      <div className="row">{tab("text", "Reply")}{tab("template", "Template")}{tab("note", "Private note")}</div>
      {blocked && mode !== "note" ? <p className="note warn">{blocked}</p> : mode === "text" ? (open ? (
        <form className="stack-s" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <textarea aria-label="Reply" value={text} onChange={(e) => { setText(e.target.value); key.current = ""; }} rows={2} style={{ minHeight: 60 }} maxLength={file ? 1024 : 4096} placeholder={file ? "Caption (optional)" : "Write a reply"} required={!file} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (text.trim() || file) void send(); } }} />
          <div className="row between"><label className="btn sm">{file ? file.name.slice(0, 30) : "Attach a file"}<input type="file" className="sr" onChange={(e) => { setFile(e.target.files?.[0] ?? null); key.current = ""; }} /></label>{file && <button type="button" className="btn sm bare" onClick={() => setFile(null)}>Remove file</button>}<span className="grow" /><button className="btn primary sm" disabled={busy}>{busy ? "Sending…" : "Send"}</button></div>
        </form>
      ) : <p className="note">WhatsApp allows free replies for 24 hours after the customer&apos;s last message. That time has passed, so send an approved template.</p>) : mode === "template" ? (templates.length ? (
        <div className="stack-s"><TemplateFields templates={templates} value={tpl} set={(v) => { setTpl(v); key.current = ""; }} vars={vars} /><div className="row"><button type="button" className="btn primary sm" disabled={busy || !isComplete(templates, tpl, vars)} onClick={() => run(async () => { await post({ type: "template", templateId: tpl.id, mapping: tpl.mapping }); setTpl({ id: "", mapping: {} }); })}>{busy ? "Sending…" : "Send template"}</button></div></div>
      ) : <p className="note">There are no approved templates for this number yet. <Link href="/templates">Open Templates</Link></p>) : (
        <form className="stack-s" onSubmit={(e) => { e.preventDefault(); void run(async () => { await call("POST", `conversations/${id}/notes`, { body: note }); setNote(""); }); }}>
          <textarea aria-label="Private note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} style={{ minHeight: 60 }} placeholder="Only your team sees this" required />
          <div className="row"><button className="btn primary sm" disabled={busy}>Save note</button></div>
        </form>
      )}
      {error && <p className="note bad" role="alert">{error}</p>}
    </div>
  );
}

/** Scrolls to the newest message and clears the unread mark when a person opens the thread. */
export function ThreadEffects({ id, unread, last }: { id: string; unread: boolean; last: string }) {
  const router = useRouter();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => { ref.current?.parentElement?.scrollTo({ top: 1e9 }); }, [id, last]);
  useEffect(() => { if (unread) call("PATCH", `conversations/${id}`, { read: true }).then(() => router.refresh(), () => undefined); }, [id, unread, router]);
  return <span ref={ref} />;
}

export function ConversationSettings({ id, assigneeId, labels, contact, team }: { id: string; assigneeId: string | null; labels: string[]; contact: { id: string; name: string } | null; team: { id: string; name: string }[] }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [label, setLabel] = useState("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; name: string; company: string | null }[]>([]);
  const patch = (b: object) => call("PATCH", `conversations/${id}`, b).then(() => { setError(""); router.refresh(); }, (e) => setError(messageOf(e)));
  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => call<{ data: typeof hits }>("GET", `contacts?pageSize=6&q=${encodeURIComponent(q)}`).then((r) => setHits(r.data), (e) => setError(messageOf(e))), 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="stack">
      <Field label="Assigned to"><select value={assigneeId ?? ""} onChange={(e) => patch({ assigneeId: e.target.value || null })}><option value="">Nobody</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      <div className="stack-s">
        <span className="strong small">Labels</span>
        <div className="row" style={{ gap: 5 }}>{labels.map((l) => <button key={l} type="button" className="tag" style={{ border: 0, cursor: "pointer" }} aria-label={`Remove label ${l}`} onClick={() => patch({ labels: labels.filter((x) => x !== l) })}>{l} ×</button>)}</div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void patch({ labels: [...labels, label] }); setLabel(""); }}><input aria-label="New label" className="grow" style={{ width: 90 }} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} required /><button className="btn sm">Add</button></form>
      </div>
      {contact ? <div className="stack-s"><span className="strong small">Contact</span><Link href={`/contacts/${contact.id}`}>{contact.name}</Link><button type="button" className="btn sm" onClick={() => patch({ contactId: null })}>Unlink</button></div> : (
        <div className="stack-s">
          <Field label="Link to a contact"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" /></Field>
          <ul className="plain stack-s">{q.trim().length >= 2 && hits.map((h) => <li key={h.id}><button type="button" className="btn sm" onClick={() => patch({ contactId: h.id })}>{h.name}{h.company && `, ${h.company}`}</button></li>)}</ul>
        </div>
      )}
      {error && <p className="note bad" role="alert">{error}</p>}
    </div>
  );
}

export function RetryMessage({ id, unknown }: { id: string; unknown: boolean }) {
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [error, setError] = useState("");
  const go = () => call("POST", `messages/${id}/retry`, { confirm: unknown }).then(() => router.refresh(), (e) => setError(messageOf(e)));
  if (error) return <span role="alert">{error}</span>;
  if (ask) return <span>It may already have arrived. <button type="button" className="btn sm" onClick={go}>Send again anyway</button></span>;
  return <button type="button" className="btn sm" onClick={() => (unknown ? setAsk(true) : go())}>Send again</button>;
}

export function TestTemplate({ template, linked }: { template: Tpl; linked: boolean }) {
  const [v, set] = useState<{ id: string; mapping: Mapping }>({ id: template.id, mapping: {} });
  const [state, setState] = useState<{ busy?: boolean; error?: string; ok?: boolean }>({});
  if (template.unsupported) return <p className="note warn">{template.unsupported}</p>;
  return (
    <div className="stack">
      <TemplateFields templates={[template]} value={v} set={set} />
      {template.status !== "APPROVED" ? <p className="note">You can preview this template, but it cannot be sent until Meta approves it.</p> : !linked ? <p className="note">To send a test, first link your own WhatsApp in <Link href="/settings/whatsapp-follow-ups">Settings</Link>. Tests go only to your own number.</p> : (
        <div className="row"><button type="button" className="btn primary" disabled={state.busy || !isComplete([template], v)} onClick={() => { setState({ busy: true }); call("POST", `whatsapp/templates/${template.id}/test`, { mapping: v.mapping, key: newKey() }).then(() => setState({ ok: true }), (e) => setState({ error: messageOf(e) })); }}>Send a test to my number</button></div>
      )}
      {state.ok && <p className="note good" role="status">Queued. Its delivery status appears under Message log.</p>}
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
    </div>
  );
}

type Btn = { type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER"; text: string; url: string; example: string; phone_number: string };
export function TemplateBuilder({ connections }: { connections: { id: string; name: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState({ connectionId: connections[0]?.id ?? "", name: "", language: "en", category: "UTILITY", header: "", body: "", footer: "" });
  const [ex, setEx] = useState<Record<string, string>>({});
  const [buttons, setButtons] = useState<Btn[]>([]);
  const [state, setState] = useState<{ busy?: boolean; error?: string; status?: string }>({});
  const on = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const parts: TemplateComponent[] = [...(f.header ? [{ type: "HEADER", format: "TEXT", text: f.header }] : []), { type: "BODY", text: f.body }, ...(f.footer ? [{ type: "FOOTER", text: f.footer }] : []), ...(buttons.length ? [{ type: "BUTTONS", buttons: buttons.map((b) => ({ type: b.type, text: b.text })) }] : [])];
  const slots = templateSlots(parts).filter((s) => s.component !== "button");
  const edit = (i: number, p: Partial<Btn>) => setButtons(buttons.map((b, k) => (k === i ? { ...b, ...p } : b)));
  if (state.status) return <div className="stack"><p className="note">Submitted. Meta&apos;s current status is <strong>{state.status}</strong>. It can be used once Meta approves it.</p></div>;
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      setState({ busy: true });
      const b = buttons.map((x) => (x.type === "QUICK_REPLY" ? { type: x.type, text: x.text } : x.type === "URL" ? { type: x.type, text: x.text, url: x.url, ...(x.example ? { example: x.example } : {}) } : { type: x.type, text: x.text, phone_number: x.phone_number }));
      call<{ status: string }>("POST", "whatsapp/templates", { ...f, buttons: b, examples: ex }).then((r) => { setState({ status: r.status }); router.refresh(); }, (x) => setState({ error: messageOf(x) }));
    }}>
      <div className="fields">
        {connections.length > 1 && <Field label="WhatsApp account"><select value={f.connectionId} onChange={on("connectionId")}>{connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Name" hint="Lower-case letters, numbers and underscores."><input value={f.name} onChange={on("name")} pattern="[a-z0-9_]+" required /></Field>
        <Field label="Language code" hint="For example en, en_US or hi."><input value={f.language} onChange={on("language")} required /></Field>
        <Field label="Category" hint="Meta may change this."><select value={f.category} onChange={on("category")}><option value="UTILITY">Utility</option><option value="MARKETING">Marketing</option></select></Field>
      </div>
      <Field label="Header (optional)"><input value={f.header} onChange={on("header")} maxLength={60} /></Field>
      <Field label="Body" hint="Use {{1}}, {{2}} for details that change. The body cannot start or end with one."><textarea value={f.body} onChange={on("body")} maxLength={1024} required /></Field>
      <Field label="Footer (optional)"><input value={f.footer} onChange={on("footer")} maxLength={60} /></Field>
      {slots.map((s) => <Field key={s.key} label={`Example for ${s.label}`} hint="Meta's reviewers see this. Do not use a real person's details."><input required value={ex[s.key] ?? ""} onChange={(e) => setEx({ ...ex, [s.key]: e.target.value })} /></Field>)}
      {buttons.map((b, i) => (
        <div key={i} className="fields" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
          <Field label={`Button ${i + 1}`}><select value={b.type} onChange={(e) => edit(i, { type: e.target.value as Btn["type"] })}><option value="QUICK_REPLY">Quick reply</option><option value="URL">Open a link</option><option value="PHONE_NUMBER">Call a number</option></select></Field>
          <Field label="Label"><input value={b.text} maxLength={25} required onChange={(e) => edit(i, { text: e.target.value })} /></Field>
          {b.type === "URL" && <Field label="Link" hint="May end with {{1}}."><input value={b.url} required onChange={(e) => edit(i, { url: e.target.value })} /></Field>}
          {b.type === "URL" && b.url.includes("{{") && <Field label="Full example link"><input value={b.example} required onChange={(e) => edit(i, { example: e.target.value })} /></Field>}
          {b.type === "PHONE_NUMBER" && <Field label="Phone number"><input value={b.phone_number} required onChange={(e) => edit(i, { phone_number: e.target.value })} /></Field>}
          <button type="button" className="btn sm" style={{ alignSelf: "end" }} onClick={() => setButtons(buttons.filter((_, k) => k !== i))}>Remove</button>
        </div>
      ))}
      <div className="row"><button type="button" className="btn sm" disabled={buttons.length >= 10} onClick={() => setButtons([...buttons, { type: "QUICK_REPLY", text: "", url: "", example: "", phone_number: "" }])}>Add a button</button></div>
      <Bubble p={previewTemplate(parts, ex)} />
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
      <div className="row"><button className="btn primary" disabled={state.busy}>{state.busy ? "Submitting…" : "Submit to Meta for review"}</button></div>
    </form>
  );
}

export function AutomationForm({ templates, numbers }: { templates: Tpl[]; numbers: { id: string; label: string; connectionId: string }[] }) {
  const [asset, setAsset] = useState(numbers[0]?.id ?? "");
  const [v, set] = useState<{ id: string; mapping: Mapping }>({ id: "", mapping: {} });
  const conn = numbers.find((n) => n.id === asset)?.connectionId;
  return (
    <ActionForm to="whatsapp/automations" submit="Create, turned off" done="Created. Turn it on when you are ready." extra={{ templateId: v.id, mapping: v.mapping }}>
      <Field label="Name"><input name="name" defaultValue="After a card is saved" required /></Field>
      <Field label="Send to"><select name="recipient"><option value="CONTACT">The person on the card, only if they agreed to WhatsApp messages</option><option value="MEMBER">The teammate who saved the card, on their linked number</option></select></Field>
      <Field label="From"><select name="assetId" value={asset} onChange={(e) => { setAsset(e.target.value); set({ id: "", mapping: {} }); }}>{numbers.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}</select></Field>
      <TemplateFields templates={templates.filter((t) => t.connectionId === conn)} value={v} set={set} />
    </ActionForm>
  );
}

export function ReminderTemplate({ templates, current }: { templates: Tpl[]; current: { id: string; mapping: Mapping } | null }) {
  const [v, set] = useState(current ?? { id: "", mapping: {} as Mapping });
  return (
    <ActionForm to="workspace/reminder-template" method="PUT" submit="Save" done="Saved." extra={{ templateId: v.id || null, mapping: v.mapping }}>
      <p className="small soft">Write <code>{"{task}"}</code> where the follow-up goes and <code>{"{when}"}</code> where the time goes.</p>
      <TemplateFields templates={templates} value={v} set={set} free />
      {v.id && <div><button type="button" className="btn sm" onClick={() => set({ id: "", mapping: {} })}>Use no template</button></div>}
    </ActionForm>
  );
}

export function LinkPhone({ number }: { number: string | null }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  if (!number) return <p className="soft">Available once the workspace has connected WhatsApp.</p>;
  return (
    <div className="stack-s">
      {code ? <p className="note">From your own WhatsApp, send <strong className="mono">LINK {code}</strong> to <strong>{number}</strong> within 10 minutes. <a href={`https://wa.me/${number.replace(/\D/g, "")}?text=${encodeURIComponent(`LINK ${code}`)}`} target="_blank" rel="noreferrer">Open WhatsApp</a></p> : <div><button type="button" className="btn" onClick={() => call<{ code: string }>("POST", "whatsapp/link").then((r) => setCode(r.code), (e) => setError(messageOf(e)))}>Get a code</button></div>}
      {error && <p className="note bad" role="alert">{error}</p>}
    </div>
  );
}

// ───────── Meta Embedded Signup ─────────

type FB = { init: (o: object) => void; login: (cb: (r: { authResponse?: { code?: string } }) => void, o: object) => void };
declare global { interface Window { FB?: FB; fbAsyncInit?: () => void } }
type Ids = { wabaId: string; phoneNumberId?: string; businessId?: string };

/** Meta offers a number that is in use in the WhatsApp Business app by default in v5, and only on request in v4. */
const signupExtras = (version: "v4" | "v5", onPhone: boolean) =>
  version === "v5" ? { version, ...(onPhone ? {} : { features: [{ name: "whatsapp_business_app_onboarding", enabled: false }] }) } : { setup: {}, ...(onPhone ? { featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" } : {}) };

export function ConnectWhatsApp({ appId, configId, graphVersion, version }: { appId: string; configId: string; graphVersion: string; version: "v4" | "v5" }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<{ busy?: string; error?: string }>({});
  const [onPhone, setOnPhone] = useState(false);
  const run = useRef<{ state?: Promise<string>; code?: string; ids?: Ids; sent?: boolean }>({});

  useEffect(() => {
    const init = () => { window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version: graphVersion }); setReady(true); };
    if (window.FB) { init(); return; }
    window.fbAsyncInit = init;
    const s = Object.assign(document.createElement("script"), { src: "https://connect.facebook.net/en_US/sdk.js", async: true, crossOrigin: "anonymous" });
    s.onerror = () => setState({ error: "Meta's sign-up script did not load. A browser extension or network filter may be blocking connect.facebook.net." });
    document.head.append(s);
  }, [appId, graphVersion]);

  // The code from Meta lasts 30 seconds, so finish as soon as both halves have arrived.
  const finish = useRef(async () => {});
  useEffect(() => {
    finish.current = async () => {
      const r = run.current;
      if (!r.code || !r.ids || r.sent) return;
      r.sent = true;
      setState({ busy: "Checking the connection with Meta…" });
      try {
        const res = await call<{ status: string }>("POST", "whatsapp/onboarding/finish", { state: await r.state, code: r.code, ...r.ids });
        router.push(`/settings/whatsapp?whatsapp=${res.status}`);
        router.refresh();
      } catch (e) { setState({ error: messageOf(e) }); }
    };
    const on = (e: MessageEvent) => {
      let host = "";
      try { host = new URL(e.origin).hostname; } catch { return; }
      if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return;
      let m: { type?: string; event?: string; data?: Record<string, unknown> };
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.type !== "WA_EMBEDDED_SIGNUP") return;
      const d = m.data ?? {};
      const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : Array.isArray(v) && v[0] ? String(v[0]) : undefined);
      const waba = str(d.waba_id) ?? str(d.messaging_account_ids);
      if (m.event?.startsWith("FINISH") && waba) {
        run.current.ids = { wabaId: waba, phoneNumberId: str(d.phone_number_id), businessId: str(d.business_id) };
        void finish.current();
      } else if (m.event === "CANCEL" || m.event === "ERROR") {
        const error = str(d.error_message);
        void run.current.state?.then((s) => call("POST", "whatsapp/onboarding/exit", { state: s, step: str(d.current_step), error }).catch(() => undefined));
        setState({ error: error ? `Meta: ${error}` : "Meta's window was closed before setup finished. Nothing was connected." });
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [router]);

  const start = () => {
    const attempt = call<{ state: string }>("POST", "whatsapp/onboarding").then((r) => r.state);
    attempt.catch((e) => setState({ error: messageOf(e) }));
    run.current = { state: attempt };
    setState({ busy: "Finish the steps in Meta's window…" });
    // Called straight from the click, or the browser blocks the window.
    window.FB!.login((r) => {
      const code = r.authResponse?.code;
      if (!code) { setState((s) => (s.error ? s : { error: "Meta did not authorise the connection. Nothing was connected." })); return; }
      run.current.code = code;
      void finish.current();
      setTimeout(() => { if (!run.current.sent) setState({ error: "Meta did not report which WhatsApp account was chosen. Try again." }); }, 20_000);
    }, { config_id: configId, response_type: "code", override_default_response_type: true, extras: signupExtras(version, onPhone) });
  };
  return (
    <div className="stack">
      <fieldset className="choices" disabled={Boolean(state.busy)}>
        <legend className="sr">Number</legend>
        <label className="check"><input type="radio" name="number" checked={!onPhone} onChange={() => setOnPhone(false)} /><span><strong>A new number</strong><br /><span className="small soft">It can receive a call or SMS and is not in use on WhatsApp.</span></span></label>
        <label className="check"><input type="radio" name="number" checked={onPhone} onChange={() => setOnPhone(true)} /><span><strong>The number in my WhatsApp Business app</strong><br /><span className="small soft">You keep using the app on your phone. New messages appear in both places. Older chats stay on the phone.</span></span></label>
      </fieldset>
      <div className="row"><button type="button" className="btn fb" disabled={!ready || Boolean(state.busy)} onClick={start}><FacebookMark />{ready ? "Login with Facebook" : state.error ? "Meta is unavailable" : "Loading Meta…"}</button></div>
      {state.busy && <p className="note" role="status">{state.busy}</p>}
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
    </div>
  );
}
