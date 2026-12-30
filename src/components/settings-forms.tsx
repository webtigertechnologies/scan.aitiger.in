"use client";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CRM_FORMS } from "@/lib/crm";
import { MAIL_PROVIDERS, type MailProvider } from "@/lib/mail";
import { applyCase, fillMessage, MESSAGE_VARIABLES, type MessageVars, NAME_CASES, NAME_FORMATS, type NameCase, nameFor, type NameFormat, type ReadyMessage } from "@/lib/prefs";
import { ActionForm, call, messageOf } from "./client";
import { Field } from "./ui";

/** Saves as soon as it is pressed, and goes back if the server says no. */
export function Switch({ label, on, to, method = "PATCH", name, disabled }: { label: string; on: boolean; to: string; method?: string; name: string; disabled?: boolean }) {
  const router = useRouter();
  const [s, set] = useState<{ on: boolean; from: boolean; busy?: boolean; error?: string }>({ on, from: on });
  if (s.from !== on && !s.busy) set({ on, from: on });
  async function flip() {
    const next = !s.on;
    set({ on: next, from: on, busy: true });
    await call(method, to, { [name]: next }).then(() => { set({ on: next, from: on }); router.refresh(); }, (e) => set({ on: !next, from: on, error: messageOf(e) }));
  }
  return <span className="stack-s" style={{ justifyItems: "end" }}><button type="button" role="switch" aria-checked={s.on} aria-label={label} className="switch" disabled={disabled || s.busy} onClick={flip}><span /></button>{s.error && <span className="small bad-hint" role="alert">{s.error}</span>}</span>;
}

const THEMES = { light: "Light", dark: "Dark", system: "Same as device" } as const;
export type Theme = keyof typeof THEMES;
/** Kept in a cookie, so the right colours are there from the first moment and only on this device. */
export function ThemePicker({ now }: { now: Theme }) {
  const [at, setAt] = useState(now);
  return (
    <span className="segments" role="radiogroup" aria-label="Appearance">
      {(Object.keys(THEMES) as Theme[]).map((t) => <label key={t}><input type="radio" name="theme" className="sr" checked={at === t} onChange={() => { document.cookie = `theme=${t}; path=/; max-age=31536000; samesite=lax`; document.documentElement.dataset.theme = t; setAt(t); }} /><span>{THEMES[t]}</span></label>)}
    </span>
  );
}

export function EventForm({ name, until, events }: { name: string; until: string; events: string[] }) {
  const router = useRouter();
  return (
    <ActionForm key={name + until} to="me/preferences" method="PATCH" submit={name ? "Save" : "Start tagging"} done="Saved. Cards you scan from now on get this event." transform={(f) => ({ event: { name: f.name, until: f.until } })}>
      <div className="fields"><Field label="Event or place"><input name="name" defaultValue={name} list="events" required maxLength={200} placeholder="India Expo 2027" /></Field><Field label="Last day (optional)" hint="Tagging stops by itself after this day."><input name="until" type="date" defaultValue={until} /></Field></div>
      <datalist id="events">{events.map((e) => <option key={e} value={e} />)}</datalist>
      {name && <div><button type="button" className="btn sm" onClick={() => call("PATCH", "me/preferences", { event: null }).then(() => router.refresh(), () => router.refresh())}>Stop tagging</button></div>}
    </ActionForm>
  );
}

export function NameForm({ format, spelling }: { format: NameFormat; spelling: NameCase }) {
  const [f, setF] = useState(format);
  const [k, setK] = useState(spelling);
  const shown = nameFor(f, { name: applyCase(k, "ASHA RAO"), company: "Rao Textiles", event: "India Expo 2027" });
  return (
    <ActionForm to="me/preferences" method="PATCH" done="Saved.">
      <fieldset className="choices"><legend>Spelling</legend>{(Object.keys(NAME_CASES) as NameCase[]).map((x) => <label key={x} className="check"><input type="radio" name="nameCase" value={x} checked={k === x} onChange={() => setK(x)} /><span>{NAME_CASES[x]}</span></label>)}</fieldset>
      <fieldset className="choices"><legend>Name in your phone and in Google Contacts</legend>{(Object.keys(NAME_FORMATS) as NameFormat[]).map((x) => <label key={x} className="check"><input type="radio" name="nameFormat" value={x} checked={f === x} onChange={() => setF(x)} /><span>{NAME_FORMATS[x].label}<br /><span className="small soft">{NAME_FORMATS[x].example}</span></span></label>)}</fieldset>
      <p className="note">A card that prints <strong>ASHA RAO</strong> is saved to your phone as <strong>{shown}</strong>.</p>
    </ActionForm>
  );
}

const SAMPLE: MessageVars = { "contact.first_name": "Asha", "contact.name": "Asha Rao", "contact.company": "Rao Textiles", "contact.title": "Owner", "contact.city": "Surat", "contact.event": "India Expo 2027" };
function Insert({ into }: { into: (text: string) => void }) {
  return <select aria-label="Insert a detail" value="" style={{ width: "auto" }} onChange={(e) => into(`{{${e.target.value}}}`)}><option value="" disabled>Insert a detail…</option>{Object.entries(MESSAGE_VARIABLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>;
}
export function MessagesEditor({ start, sender, link }: { start: ReadyMessage[]; sender: string; link: string }) {
  const router = useRouter();
  const [list, setList] = useState(start);
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: boolean }>({});
  const change = (id: string, c: Partial<ReadyMessage>) => { setList((l) => l.map((m) => (m.id === id ? { ...m, ...c } : m))); set({}); };
  return (
    <form className="stack" onSubmit={async (e) => { e.preventDefault(); set({ busy: true }); await call("PATCH", "me/preferences", { messages: list }).then(() => { set({ ok: true }); router.refresh(); }, (x) => set({ error: messageOf(x) })); }}>
      {list.map((m, i) => (
        <fieldset key={m.id} className="item"><legend>Message {i + 1}</legend>
          <Field label="Name" hint="Only you see this."><input value={m.name} maxLength={60} required onChange={(e) => change(m.id, { name: e.target.value })} /></Field>
          <Field label="Message"><textarea value={m.body} rows={4} maxLength={1000} required onChange={(e) => change(m.id, { body: e.target.value })} /></Field>
          <div className="row between"><Insert into={(t) => change(m.id, { body: `${m.body}${/\s$/.test(m.body) || !m.body ? "" : " "}${t}` })} /><button type="button" className="btn sm danger" onClick={() => { setList(list.filter((x) => x.id !== m.id)); set({}); }}>Remove</button></div>
          <div className="phone"><div className="bubble pre small">{fillMessage(m.body, { ...SAMPLE, "sender.name": sender, "card.link": link }) || "Your message appears here."}</div></div>
        </fieldset>
      ))}
      {!list.length && <p className="soft">You have no ready-made messages.</p>}
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      {s.ok && <p className="note good" role="status">Saved.</p>}
      <div className="row"><button className="btn primary" disabled={s.busy}>{s.busy ? "Saving…" : "Save messages"}</button>{list.length < 20 && <button type="button" className="btn" onClick={() => setList([...list, { id: `m${Date.now().toString(36)}`, name: "", body: "" }])}>Add a message</button>}</div>
    </form>
  );
}
/** Opens WhatsApp on this device with the text filled in. The person presses send there, so nothing goes out by itself. */
export function ReadyMessages({ messages, vars, phones }: { messages: ReadyMessage[]; vars: MessageVars; phones: { value: string; digits: string }[] }) {
  const [id, setId] = useState(messages[0]?.id ?? "");
  const pick = (x: string) => fillMessage(messages.find((m) => m.id === x)?.body ?? "", vars);
  const [text, setText] = useState(() => pick(id));
  const [to, setTo] = useState(phones[0]?.digits ?? "");
  return (
    <div className="stack">
      {phones.length > 1 && <Field label="Number"><select value={to} onChange={(e) => setTo(e.target.value)}>{phones.map((p) => <option key={p.digits} value={p.digits}>{p.value}</option>)}</select></Field>}
      {messages.length > 0 && <Field label="Message"><select value={id} onChange={(e) => { setId(e.target.value); setText(pick(e.target.value)); }}>{messages.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>}
      <Field label="Text" hint="WhatsApp opens on this device with this text. You press send there."><textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="row"><a className="btn primary" href={`https://wa.me/${to}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer noopener">Open in WhatsApp</a><a className="btn" href="/settings/messages">Edit messages</a></div>
    </div>
  );
}

export function MailboxForm({ address, name }: { address: string; name: string }) {
  const [p, setP] = useState<MailProvider>("gmail");
  const m = MAIL_PROVIDERS[p];
  return (
    <ActionForm to="mailbox" submit="Connect" busy="Checking with the mail server…" done="Connected.">
      <Field label="Where is your email?"><select name="provider" value={p} onChange={(e) => setP(e.target.value as MailProvider)}>{Object.entries(MAIL_PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select></Field>
      <p className="small soft">{m.help} {m.link && <a href={m.link} target="_blank" rel="noreferrer">Open that page</a>}</p>
      <div className="fields">
        <Field label="Email address"><input name="address" type="email" defaultValue={address} required autoComplete="email" /></Field>
        <Field label="Name people see"><input name="fromName" defaultValue={name} required maxLength={100} /></Field>
        <Field label={m.password}><input key={p} name="password" type="password" required autoComplete="off" /></Field>
        {p === "other" && <><Field label="Mail server"><input name="host" required placeholder="mail.example.com" /></Field><Field label="Port"><select name="port" defaultValue="465"><option value="465">465 (SSL)</option><option value="587">587 (STARTTLS)</option></select></Field><Field label="User name" hint="Leave empty if it is your email address."><input name="username" autoComplete="off" /></Field></>}
      </div>
      <p className="small soft">The password is checked with the mail server first, then stored encrypted. It is used only to send, never to read your mail.</p>
    </ActionForm>
  );
}
export function SignInButton({ to, children }: { to: string; children: ReactNode }) {
  const [error, setError] = useState("");
  return <span className="row"><button type="button" className="btn primary" onClick={() => call<{ url: string }>("POST", to).then((r) => location.assign(r.url), (e) => setError(messageOf(e)))}>{children}</button>{error && <span className="small bad-hint" role="alert">{error}</span>}</span>;
}
export function AutoEmailForm({ on, subject, body, sender, link }: { on: boolean; subject: string; body: string; sender: string; link: string }) {
  const [s, setS] = useState(subject);
  const [b, setB] = useState(body);
  const vars = { ...SAMPLE, "sender.name": sender, "card.link": link };
  return (
    <ActionForm to="mailbox/auto" method="PUT" done="Saved.">
      <label className="check"><input type="checkbox" name="autoOn" defaultChecked={on} /><span>Send this email by itself when I save a scanned card that has an email address</span></label>
      <Field label="Subject"><input name="autoSubject" value={s} maxLength={200} required onChange={(e) => setS(e.target.value)} /></Field>
      <Field label="Message"><textarea name="autoBody" rows={8} value={b} maxLength={5000} required onChange={(e) => setB(e.target.value)} /></Field>
      <Insert into={(t) => setB(`${b}${/\s$/.test(b) || !b ? "" : " "}${t}`)} />
      <div className="note stack-s"><span className="small strong">How it looks for Asha Rao</span><span className="strong">{fillMessage(s, vars)}</span><span className="pre small">{fillMessage(b, vars)}</span></div>
      <p className="small soft">Each person gets it once from you. A line to stop your emails is added at the end, and people who use it are never emailed from this workspace again.</p>
    </ActionForm>
  );
}

export function CrmForm({ provider }: { provider: keyof typeof CRM_FORMS }) {
  const f = CRM_FORMS[provider];
  return (
    <ActionForm to={`integrations/crm/${provider}/connect`} submit="Connect" busy={`Checking with ${f.name}…`} done="Connected. New and changed contacts are copied from now on.">
      <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>{f.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      {f.inputs.map((i) => <Field key={i.name} label={i.label} hint={i.hint}>{i.options ? <select name={i.name}>{Object.entries(i.options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select> : <input name={i.name} type={i.secret ? "password" : "text"} required autoComplete="off" placeholder={i.placeholder} />}</Field>)}
    </ActionForm>
  );
}

/** Keeps the newest message in view. */
export function ChatEnd({ last }: { last: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { void ref.current?.parentElement?.scrollTo({ top: ref.current.offsetTop }); }, [last]);
  return <div ref={ref} />;
}

export function Unsubscribe({ token }: { token: string }) {
  return <ActionForm to={`public/unsubscribe/${token}`} submit="Stop these emails" done="Done. You will not get more emails from them through this app." />;
}
