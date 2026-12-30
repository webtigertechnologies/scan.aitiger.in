"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionForm, call, Copy, messageOf } from "./client";
import { MobileField } from "./mobile";
import { GoogleMark } from "./brand";
import { Field } from "./ui";

export function InviteForm({ roles }: { roles: string[] }) {
  const [r, setR] = useState<{ link: string; share: string } | null>(null);
  const [phone, setPhone] = useState("");
  return (
    <div className="stack">
      <ActionForm to="team/invitations" submit="Create invitation" extra={{ phone }} onDone={(x) => { setR(x as typeof r); setPhone(""); }}>
        <div className="fields"><MobileField value={phone} onChange={setPhone} /><Field label="Role"><select name="role" defaultValue="MEMBER">{roles.map((x) => <option key={x} value={x}>{x[0] + x.slice(1).toLowerCase()}</option>)}</select></Field></div>
      </ActionForm>
      {r && <div className="note stack-s"><span>Send this link to your teammate:</span><code>{r.link}</code><span className="row"><a className="btn sm" href={r.share} target="_blank" rel="noreferrer">Send on WhatsApp</a><Copy text={r.link} label="Copy link" /></span><span className="small">It works once, for 7 days, and only with that mobile number. It is not shown again.</span></div>}
    </div>
  );
}
export function RoleSelect({ id, role, roles }: { id: string; role: string; roles: string[] }) {
  const router = useRouter();
  const [error, setError] = useState("");
  return <span><select aria-label="Role" value={role} style={{ width: "auto" }} onChange={(e) => call("PATCH", `team/${id}`, { role: e.target.value }).then(() => { setError(""); router.refresh(); }, (x) => setError(messageOf(x)))}>{roles.map((r) => <option key={r} value={r}>{r[0] + r.slice(1).toLowerCase()}</option>)}</select>{error && <div className="small" role="alert" style={{ color: "var(--bad)" }}>{error}</div>}</span>;
}
export function GoogleConnect({ provider, label }: { provider: string; label: string }) {
  const [error, setError] = useState("");
  return <span className="row"><button type="button" className="btn brand" onClick={() => call<{ url: string }>("POST", `integrations/google/${provider}/connect`).then((r) => location.assign(r.url), (e) => setError(messageOf(e)))}><GoogleMark />{label}</button>{error && <span className="small" role="alert">{error}</span>}</span>;
}
export function WebhookForm({ events }: { events: readonly string[] }) {
  const [secret, setSecret] = useState("");
  if (secret) return <div className="note good stack-s"><span>Added. Copy the signing secret now, because it is not shown again.</span><code>{secret}</code><span><Copy text={secret} /></span></div>;
  return (
    <ActionForm to="webhook-endpoints" submit="Add endpoint" onDone={(r) => setSecret(String(r.secret))}>
      <Field label="Address" hint="Must be a public https:// address."><input name="url" type="url" required placeholder="https://example.com/hooks/aitiger" /></Field>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack-s"><legend className="strong small">Send when</legend>{events.map((e) => <label key={e} className="check"><input type="checkbox" name="events[]" value={e} defaultChecked />{e}</label>)}</fieldset>
    </ActionForm>
  );
}
export function DisconnectWhatsApp({ id, manual }: { id: string; manual?: boolean }) {
  const router = useRouter();
  const [warnings, setWarnings] = useState<string[] | null>(null);
  if (warnings) return <div className="stack"><p className="note good">Disconnected. The stored access has been erased.</p>{warnings.length > 0 && <div className="note warn"><p>Please also remove this app in Meta Business settings, because Meta did not confirm every step:</p><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}<div><button type="button" className="btn" onClick={() => router.refresh()}>Done</button></div></div>;
  return (
    <ActionForm to={`whatsapp/connections/${id}/disconnect`} submit="Disconnect" danger onDone={(r) => setWarnings((r.warnings as string[]) ?? [])}>
      <p>Sending and receiving stop at once, waiting messages are cancelled, and the stored access is erased. Your account at Meta is not changed.{manual && " Your own Meta app keeps its webhook address until you remove it there."}</p>
      <label className="check"><input type="checkbox" name="deleteHistory" />Also delete the conversations and templates stored here. This cannot be undone.</label>
    </ActionForm>
  );
}
export function NearbySearch() {
  const [r, setR] = useState<{ hits: { id: string; name: string; company: string | null; city: string | null; km: number }[]; pending: number } | null>(null);
  const [state, set] = useState<{ busy?: boolean; error?: string }>({});
  return (
    <div className="stack">
      <form className="card row end" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); set({ busy: true }); call<NonNullable<typeof r>>("GET", `nearby?place=${encodeURIComponent(String(f.get("place")))}&km=${f.get("km")}`).then((x) => { setR(x); set({}); }, (x) => set({ error: messageOf(x) })); }}>
        <Field label="City or area"><input name="place" required /></Field><Field label="Within"><select name="km" defaultValue="50">{[10, 25, 50, 100, 250].map((k) => <option key={k} value={k}>{k} km</option>)}</select></Field><button className="btn primary" disabled={state.busy}>{state.busy ? "Searching…" : "Search"}</button>
      </form>
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
      {r && <div className="card stack">{r.hits.length ? <ul className="plain stack-s">{r.hits.map((h) => <li key={h.id} className="row between"><span><a href={`/contacts/${h.id}`}>{h.name}</a>{h.company && `, ${h.company}`}</span><span className="soft num">{h.city}, {h.km} km</span></li>)}</ul> : <p>No contacts in that area.</p>}{r.pending > 0 && <p className="small soft">{r.pending} contacts are still being located.</p>}<p className="small soft">Distances are measured between cities, not street addresses.</p></div>}
    </div>
  );
}
