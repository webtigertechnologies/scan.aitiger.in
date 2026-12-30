"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, call, formJson, messageOf } from "./client";
import { tenDigits, toE164 } from "@/lib/mobile";
import { Badge, Field } from "./ui";

type Opt = { id: string; name: string };
type Dup = { id: string; name: string; company: string | null; reason: string };
export type ContactValues = Partial<Record<"name" | "mobile" | "company" | "title" | "website" | "address" | "city" | "region" | "country" | "industry" | "event" | "note" | "leadStatus" | "ownerId", string | null>> & { phones?: string[]; emails?: string[]; tags?: string[] };

/** One form for adding, editing and reviewing a scanned card. */
export function ContactForm({ mode, id, v = {}, team, low = [], options }: { mode: "new" | "edit" | "scan"; id?: string; v?: ContactValues; team: Opt[]; low?: string[]; options?: { events: string[]; industries: string[] } }) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dups, setDups] = useState<Dup[] | null>(null);
  async function save(choice?: "new" | { contactId: string }) {
    const body: Record<string, unknown> = formJson(ref.current!);
    setBusy(true);
    setError("");
    try {
      if (mode === "edit") {
        await call("PATCH", `contacts/${id}`, body);
        router.push(`/contacts/${id}`);
      } else if (mode === "new") {
        const r = await call<{ id: string }>("POST", "contacts", { ...body, allowDuplicate: choice === "new" });
        router.push(`/contacts/${r.id}`);
      } else {
        const r = await call<{ contactId: string }>("POST", `scans/${id}/save`, { ...body, duplicate: !choice ? { action: "ask" } : choice === "new" ? { action: "new" } : { action: "update", contactId: choice.contactId } });
        router.push(`/contacts/${r.contactId}?saved=1`);
      }
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === "duplicates") setDups((e.details as { duplicates: Dup[] }).duplicates);
      else setError(messageOf(e));
      setBusy(false);
    }
  }
  const input = (name: keyof ContactValues, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} hint={low.includes(name) ? "Hard to read on the card. Please check." : undefined}>
      <input name={name} defaultValue={(v[name] as string) ?? ""} className={low.includes(name) ? "low" : undefined} {...props} />
    </Field>
  );
  return (
    <form ref={ref} className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); setDups(null); void save(); }}>
      <div className="fields">
        {input("name", "Name", { required: true, autoComplete: "off" })}
        {input("company", "Company")}
        {input("title", "Job title")}
        <Field label="Mobile number" hint={low.includes("mobile") ? "Hard to read on the card. Please check." : "Used for WhatsApp. 10 digits, saved as +91 and the number."}><input name="mobile" type="tel" inputMode="tel" autoComplete="off" maxLength={20} placeholder="+919876543210" defaultValue={v.mobile ?? ""} className={low.includes("mobile") ? "low" : undefined} onBlur={(e) => { const ten = tenDigits(e.target.value); if (ten) e.target.value = toE164(ten); }} /></Field>
        <Field label="Phone numbers" hint={low.includes("phones") ? "Hard to read on the card. Please check." : "Landline or any other number, one per line."}><textarea name="phones" rows={2} style={{ minHeight: 62 }} inputMode="tel" defaultValue={v.phones?.join("\n")} /></Field>
        <Field label="Emails" hint={low.includes("emails") ? "Hard to read on the card. Please check." : "One per line."}><textarea name="emails" rows={2} style={{ minHeight: 62 }} inputMode="email" defaultValue={v.emails?.join("\n")} /></Field>
        {input("website", "Website")}
        {input("address", "Street address")}
        {input("city", "City")}
        {input("region", "State")}
        {input("country", "Country")}
        {input("industry", "Industry", { list: "industries" })}
        {input("event", "Where you met", { list: "events", placeholder: "Event or place" })}
        <Field label="Lead status"><select name="leadStatus" defaultValue={v.leadStatus ?? "NEW"}>{["NEW", "HOT", "WARM", "COLD", "WON", "LOST"].map((s) => <option key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</option>)}</select></Field>
        <Field label="Owner"><select name="ownerId" defaultValue={v.ownerId ?? ""}><option value="">Nobody</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Tags" hint="Separate with commas."><input name="tags" defaultValue={v.tags?.join(", ")} /></Field>
        {mode !== "edit" && <Field label="Note" wide><textarea name="note" defaultValue={v.note ?? ""} placeholder="What did you talk about?" /></Field>}
        {mode !== "edit" && <label className="check wide"><input type="checkbox" name="whatsappOptIn" /><span>This person agreed to receive WhatsApp messages from us</span></label>}
      </div>
      <datalist id="events">{options?.events.map((o) => <option key={o} value={o} />)}</datalist>
      <datalist id="industries">{options?.industries.map((o) => <option key={o} value={o} />)}</datalist>
      {error && <p className="note bad" role="alert">{error}</p>}
      {dups && (
        <div className="note warn stack" role="alert">
          <strong>You may already have this person</strong>
          <ul className="plain stack">
            {dups.map((d) => (
              <li key={d.id} className="row between">
                <span><Link href={`/contacts/${d.id}`} target="_blank">{d.name}</Link>{d.company && `, ${d.company}`} <span className="small">({d.reason})</span></span>
                {mode === "scan" && <button type="button" className="btn sm" disabled={busy} onClick={() => save({ contactId: d.id })}>Add to this contact</button>}
              </li>
            ))}
          </ul>
          <div className="row"><button type="button" className="btn sm" disabled={busy} onClick={() => save("new")}>Save as a separate contact</button></div>
          {mode === "scan" && <p className="small">Adding to a contact fills in what is missing and never overwrites what is there.</p>}
        </div>
      )}
      <div className="row"><button className="btn primary" disabled={busy}>{busy ? "Saving…" : mode === "edit" ? "Save changes" : "Save contact"}</button></div>
    </form>
  );
}

export type Row = { id: string; name: string; company: string | null; title: string | null; mobile: string | null; phone: string | null; email: string | null; city: string | null; event: string | null; status: string; owner: string | null; tags: string[]; added: string };
export function ContactsTable({ rows, team, canEdit, canManage, archived }: { rows: Row[]; team: Opt[]; canEdit: boolean; canManage: boolean; archived: boolean }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [tag, setTag] = useState("");
  const shown = rows.map((r) => r.id);
  const on = picked.filter((p) => shown.includes(p));
  const run = async (body: object, done: string) => {
    try {
      const r = await call<{ changed: number }>("POST", "contacts/bulk", { ids: on, ...body });
      setMsg({ text: `${done}: ${r.changed}` });
      setPicked([]);
      setTag("");
      router.refresh();
    } catch (e) {
      setMsg({ text: messageOf(e), bad: true });
    }
  };
  return (
    <div className="stack">
      {on.length > 0 && (
        <div className="card row" style={{ padding: 12 }}>
          <strong>{on.length} selected</strong>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void run({ tag }, "Tagged"); }}><input aria-label="Tag" placeholder="Tag" style={{ width: 130 }} value={tag} onChange={(e) => setTag(e.target.value)} required /><button className="btn sm">Add tag</button></form>
          {canManage && <select aria-label="Assign to" style={{ width: "auto" }} value="" onChange={(e) => run({ ownerId: e.target.value }, "Assigned")}><option value="" disabled>Assign to…</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
          <a className="btn sm" href={`/api/v1/contacts/export?ids=${on.join(",")}${archived ? "&archived=1" : ""}`} download>Export</a>
          {canManage && <button type="button" className="btn sm" onClick={() => run({ archive: !archived }, archived ? "Restored" : "Archived")}>{archived ? "Restore" : "Archive"}</button>}
        </div>
      )}
      {msg && <p className={`note ${msg.bad ? "bad" : "good"}`} role="status">{msg.text}</p>}
      <div className="card flush scroll">
        <table className="cards">
          <thead><tr>{canEdit && <th><input type="checkbox" aria-label="Select all on this page" checked={on.length === rows.length} onChange={(e) => setPicked(e.target.checked ? shown : [])} /></th>}<th>Name</th><th>Mobile</th><th>Phone</th><th>Email</th><th>Met at</th><th>City</th><th>Status</th><th>Owner</th><th>Added</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {canEdit && <td><input type="checkbox" aria-label={`Select ${r.name}`} checked={on.includes(r.id)} onChange={(e) => setPicked(e.target.checked ? [...on, r.id] : on.filter((x) => x !== r.id))} /></td>}
                <td><Link className="strong" href={`/contacts/${r.id}`}>{r.name}</Link><div className="small soft">{[r.title, r.company].filter(Boolean).join(", ")}</div>{r.tags.length > 0 && <div className="row" style={{ gap: 4, marginTop: 3 }}>{r.tags.map((t) => <span key={t} className="tag">#{t}</span>)}</div>}</td>
                <td className="small num">{r.mobile && <a href={`tel:${r.mobile}`}>{r.mobile}</a>}</td>
                <td className="small num">{r.phone}</td>
                <td className="small" style={{ overflowWrap: "anywhere", minWidth: "12.5em" }}>{r.email}</td>
                <td>{r.event}</td>
                <td>{r.city}</td>
                <td><Badge s={r.status} /></td>
                <td>{r.owner}</td>
                <td className="num small">{r.added}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Preview = { headers: string[]; mapping: Record<string, number>; total: number; sample: { row: number; name: string; company: string | null; duplicate: string | null; error: string | null }[]; duplicates: number; invalid: number; needsName: boolean };
const quote = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** Excel files are opened in the browser and handed on as text, so both kinds take the same path. */
async function asCsv(f: File) {
  if (!/\.xlsx$/i.test(f.name)) {
    if (/\.(xls|xlsm|xlsb|numbers|ods)$/i.test(f.name)) throw new Error("Save this file as .xlsx or .csv first, then choose it again.");
    return f.text();
  }
  const { readSheet } = await import("read-excel-file/universal-single-thread");
  const rows = await readSheet(f).catch(() => { throw new Error("This Excel file could not be opened. If it has a password, remove it first."); });
  const cell = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
  return rows.map((r) => r.map((v) => quote(cell(v))).join(",")).join("\n");
}
export function ImportWizard({ fields }: { fields: Record<string, string> }) {
  const [csv, setCsv] = useState("");
  const [p, setP] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dup, setDup] = useState("skip");
  const [res, setRes] = useState<{ created: number; updated: number; skipped: number; errors: { row: number; message: string }[] } | null>(null);
  const look = async (text: string, mapping?: Record<string, number>) => {
    setBusy(true);
    setError("");
    await call<Preview>("POST", "contacts/import/preview", { csv: text, mapping }).then(setP, (e) => setError(messageOf(e)));
    setBusy(false);
  };
  if (res) {
    return (
      <div className="card stack">
        <h2>Import finished</h2>
        <p>{res.created} added, {res.updated} updated, {res.skipped} skipped, {res.errors.length} with problems.</p>
        {res.errors.length > 0 && <ul className="small">{res.errors.slice(0, 50).map((e) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul>}
        <div className="row"><Link className="btn primary" href="/contacts">See contacts</Link></div>
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="card stack">
        <Field label="Excel or CSV file" hint="The first sheet is used, and its first row must hold column names. Up to 2,000 contacts at a time.">
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setP(null); setError(""); await asCsv(f).then((t) => { setCsv(t); return look(t); }, (x) => setError(messageOf(x))); }} />
        </Field>
        {busy && <p role="status">Checking the file…</p>}
        {error && <p className="note bad" role="alert">{error}</p>}
      </div>
      {p && (
        <>
          <div className="card stack">
            <h2>Match the columns</h2>
            {p.needsName && <p className="note warn">Choose which column holds the name.</p>}
            <div className="fields">
              {Object.entries(fields).map(([k, label]) => (
                <Field key={k} label={label}>
                  <select value={p.mapping[k] ?? ""} onChange={(e) => { const m = { ...p.mapping }; if (e.target.value === "") delete m[k]; else m[k] = Number(e.target.value); void look(csv, m); }}>
                    <option value="">Not in this file</option>
                    {p.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </Field>
              ))}
            </div>
          </div>
          {!p.needsName && (
            <div className="card stack">
              <h2>{p.total} rows found</h2>
              <p>{p.duplicates} look like contacts you already have. {p.invalid} cannot be imported.</p>
              <div className="scroll"><table><thead><tr><th>Row</th><th>Name</th><th>Company</th><th>What we noticed</th></tr></thead><tbody>{p.sample.map((s) => <tr key={s.row}><td>{s.row}</td><td>{s.name}</td><td>{s.company}</td><td>{s.error ? <Badge s="FAILED" label={s.error} /> : s.duplicate ? <Badge s="PENDING" label={`Matches ${s.duplicate}`} /> : "Ready"}</td></tr>)}</tbody></table></div>
              <Field label="When a contact already exists"><select value={dup} onChange={(e) => setDup(e.target.value)} style={{ maxWidth: 340 }}><option value="skip">Skip the row</option><option value="update">Fill in what is missing</option><option value="create">Add it as a separate contact</option></select></Field>
              <div className="row"><button type="button" className="btn primary" disabled={busy} onClick={async () => { setBusy(true); setError(""); await call<typeof res & object>("POST", "contacts/import", { csv, mapping: p.mapping, onDuplicate: dup }).then(setRes, (e) => setError(messageOf(e))); setBusy(false); }}>{busy ? "Working…" : `Import ${p.total - p.invalid} contacts`}</button></div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function MergeForm({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; name: string; company: string | null }[]>([]);
  const [pick, setPick] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => call<{ data: typeof hits }>("GET", `contacts?pageSize=8&q=${encodeURIComponent(q)}`).then((r) => setHits(r.data.filter((c) => c.id !== id)), (e) => setError(messageOf(e))), 250);
    return () => clearTimeout(t);
  }, [q, id]);
  if (pick) {
    return (
      <div className="stack">
        <p>Notes, tags, files, tasks and messages from <strong>{pick.name}</strong> move to <strong>{name}</strong>. Where both have a value, the one on {name} is kept. This cannot be undone.</p>
        {error && <p className="note bad" role="alert">{error}</p>}
        <div className="row"><button type="button" className="btn danger" onClick={() => call("POST", `contacts/${id}/merge`, { sourceId: pick.id }).then(() => { router.refresh(); location.reload(); }, (e) => setError(messageOf(e)))}>Merge</button><button type="button" className="btn" onClick={() => setPick(null)}>Back</button></div>
      </div>
    );
  }
  return (
    <div className="stack">
      <Field label="Find the other record"><input value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field>
      {error && <p className="note bad" role="alert">{error}</p>}
      <ul className="plain stack-s">{q.trim().length >= 2 && hits.map((h) => <li key={h.id}><button type="button" className="btn sm" onClick={() => setPick(h)}>{h.name}{h.company && `, ${h.company}`}</button></li>)}</ul>
    </div>
  );
}

export function EmailForm({ id, emails, templates, files, vars }: { id: string; emails: string[]; templates: { id: string; name: string; subject: string; body: string }[]; files: { id: string; fileName: string }[]; vars: Record<string, string> }) {
  const router = useRouter();
  const [s, set] = useState({ subject: "", body: "" });
  const [state, setState] = useState<{ busy?: boolean; error?: string; ok?: boolean }>({});
  const fill = (t: string) => t.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (all, k: string) => (k in vars ? vars[k]! : all));
  if (state.ok) return <p className="note good" role="status">Queued. Its status appears on the timeline.</p>;
  return (
    <form className="stack" onSubmit={async (e) => { e.preventDefault(); const f = formJson(e.currentTarget); setState({ busy: true }); await call("POST", `contacts/${id}/email`, f).then(() => { setState({ ok: true }); router.refresh(); }, (x) => setState({ error: messageOf(x) })); }}>
      <Field label="To"><select name="to">{emails.map((e) => <option key={e}>{e}</option>)}</select></Field>
      {templates.length > 0 && <Field label="Start from a template"><select defaultValue="" onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) set({ subject: fill(t.subject), body: fill(t.body) }); }}><option value="">None</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
      <Field label="Subject"><input name="subject" required value={s.subject} onChange={(e) => set({ ...s, subject: e.target.value })} /></Field>
      <Field label="Message"><textarea name="body" rows={8} required value={s.body} onChange={(e) => set({ ...s, body: e.target.value })} /></Field>
      {files.length > 0 && <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack-s"><legend className="strong small">Attach files</legend>{files.map((f) => <label key={f.id} className="check"><input type="checkbox" name="attachmentIds[]" value={f.id} />{f.fileName}</label>)}</fieldset>}
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
      <div className="row"><button className="btn primary" disabled={state.busy}>Send email</button></div>
    </form>
  );
}

export function StartChat({ contactId }: { contactId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  return <span className="row"><button type="button" className="btn" onClick={() => call<{ id: string }>("POST", "conversations", { contactId }).then((r) => router.push(`/inbox?c=${r.id}`), (e) => setError(messageOf(e)))}>Message on WhatsApp</button>{error && <span className="small" role="alert" style={{ color: "var(--bad)" }}>{error}</span>}</span>;
}
