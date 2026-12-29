"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatWhen } from "@/lib/when";
import { ActionForm, call, messageOf } from "./client";
import { Field } from "./ui";

export function TaskDone({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [s, set] = useState<"" | "busy" | "error">("");
  return <input type="checkbox" aria-label={`Mark "${title}" as done`} title={s === "error" ? "That did not save. Try again." : "Mark as done"} disabled={s === "busy"} checked={s === "busy"} onChange={() => { set("busy"); call("PATCH", `tasks/${id}`, { status: "DONE" }).then(() => router.refresh(), () => set("error")); }} />;
}

type Parsed = { title: string; dueAt: string | null; unclear: string[]; options: string[]; contact: { id: string; name: string } | null };
/** Type a sentence, check how it was read, then save. */
export function QuickTask({ zone, locale }: { zone: string; locale: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [p, setP] = useState<Parsed | null>(null);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError("");
    await f().catch((e) => setError(messageOf(e)));
    setBusy(false);
  };
  const read = () => run(async () => {
    const r = await call<Parsed>("POST", "tasks/parse", { text });
    setSaved("");
    setP(r);
    setPick(r.options[0] ?? "");
  });
  const save = () => run(async () => {
    await call("POST", "tasks", { title: p!.title, dueAt: pick || null, contactId: p!.contact?.id });
    setSaved(p!.title);
    setP(null);
    setText("");
    router.refresh();
  });
  return (
    <div className="stack">
      <form className="row" onSubmit={(e) => { e.preventDefault(); void read(); }}>
        <input className="grow" style={{ width: "auto" }} aria-label="New follow-up" placeholder="Remind me to call Priya on Friday at 4 pm" value={text} onChange={(e) => { setText(e.target.value); setP(null); }} required />
        <button className="btn" disabled={busy}>Add</button>
      </form>
      {error && <p className="note bad" role="alert">{error}</p>}
      {saved && <p className="small soft" role="status">Added: {saved}</p>}
      {p && (
        <div className="note stack-s">
          <strong>{p.title || "Untitled"}</strong>
          {p.contact && <span className="small">Linked to {p.contact.name}</span>}
          {p.unclear.length > 0 && <span className="small">Please check the time: {p.unclear.join(", and ")}.</span>}
          {p.options.length === 0 ? <span className="small">No date was found, so this will have no reminder.</span> : p.options.map((o) => <label key={o} className="check"><input type="radio" name="when" checked={pick === o} onChange={() => setPick(o)} />{formatWhen(new Date(o), zone, locale)}</label>)}
          <div className="row"><button type="button" className="btn primary sm" onClick={save} disabled={busy || !p.title}>Save follow-up</button><button type="button" className="btn sm" onClick={() => setP(null)}>Cancel</button></div>
        </div>
      )}
    </div>
  );
}

type Opt = { id: string; name: string };
export type TaskValues = { id?: string; title?: string; dueAt?: string; remindAt?: string; ownerId?: string | null; priority?: string; contactId?: string | null; contactName?: string | null };
export function TaskForm({ team, v = {}, me }: { team: Opt[]; v?: TaskValues; me: string }) {
  return (
    <ActionForm to={v.id ? `tasks/${v.id}` : "tasks"} method={v.id ? "PATCH" : "POST"} submit={v.id ? "Save changes" : "Add follow-up"} done={v.id ? "Saved." : "Added."} reset={!v.id} extra={v.contactId ? { contactId: v.contactId } : undefined}>
      {v.contactName && <p className="small soft">For {v.contactName}</p>}
      <Field label="What needs doing"><input name="title" defaultValue={v.title} required maxLength={300} /></Field>
      <div className="fields">
        <Field label="Due"><input name="dueAt" type="datetime-local" defaultValue={v.dueAt} /></Field>
        <Field label="Owner"><select name="ownerId" defaultValue={v.ownerId ?? me}>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Priority"><select name="priority" defaultValue={v.priority ?? "NORMAL"}><option value="LOW">Low</option><option value="NORMAL">Normal</option><option value="HIGH">High</option></select></Field>
      </div>
      <p className="small soft">The owner is reminded at the due time.</p>
    </ActionForm>
  );
}
