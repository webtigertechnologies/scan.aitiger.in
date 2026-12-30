"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { numberProblem } from "@/lib/mobile";
import { ActionForm, call, formJson, messageOf } from "./client";
import { CodeStep, MobileField } from "./mobile";
import { Field } from "./ui";

type Found = { phones: { id: string; number: string; name: string | null; ready: boolean }[]; templates: { name: string; language: string; needsContact: boolean }[] };

/** Two steps: the access, then a choice from what Meta says it can use. */
export function SenderForm({ wabaId, savedFor, contact }: { wabaId?: string; savedFor: string[]; contact?: string | null }) {
  const [id, setId] = useState(wabaId ?? "");
  const known = savedFor.includes(id.trim());
  const [picked, setPicked] = useState(0);
  const [access, setAccess] = useState<Record<string, unknown> | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [s, set] = useState<{ busy?: boolean; error?: string }>({});
  async function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (s.busy) return;
    const f = formJson(e.currentTarget);
    set({ busy: true });
    try {
      const r = await call<Found>("POST", "platform/login-sender/check", f);
      setAccess(f); setFound(r); setPicked(0); set({});
    } catch (x) {
      set({ error: messageOf(x) });
    }
  }
  if (access && found) {
    const missing = !found.phones.length ? "Meta answered, but this account has no phone number. Add one in WhatsApp Manager and try again." : !found.templates.length ? "Meta answered, but this account has no approved authentication template with a copy-code button. Create one in WhatsApp Manager, wait for approval and try again." : null;
    if (missing) return <div className="stack"><p className="note warn">{missing}</p><div><button type="button" className="btn" onClick={() => setFound(null)}>Back</button></div></div>;
    return (
      <ActionForm to="platform/login-sender" method="PUT" submit="Save" extra={access} transform={({ template, ...f }) => { const t = found.templates[Number(template)]!; return { ...f, templateName: t.name, templateLanguage: t.language }; }}>
        <p className="note good">Meta accepted the access. Choose the number and the message.</p>
        <Field label="Send codes from"><select name="phoneNumberId">{found.phones.map((p) => <option key={p.id} value={p.id}>{p.number}{p.name ? `, ${p.name}` : ""}{p.ready ? "" : " (not registered yet)"}</option>)}</select></Field>
        <Field label="Message template"><select name="template" value={picked} onChange={(e) => setPicked(Number(e.target.value))}>{found.templates.map((t, i) => <option key={`${t.name}:${t.language}`} value={i}>{t.name} ({t.language})</option>)}</select></Field>
        {found.templates[picked]?.needsContact && <Field label="Customer care number" hint="This template says: contact us at … Enter the phone number people should see there."><input name="supportContact" maxLength={60} defaultValue={contact ?? found.phones[0]!.number} required /></Field>}
      </ActionForm>
    );
  }
  return (
    <form className="stack" onSubmit={check}>
      <Field label="WhatsApp Business Account ID" hint="In Meta Business settings, under Accounts, WhatsApp accounts."><input name="wabaId" inputMode="numeric" autoComplete="off" value={id} onChange={(e) => setId(e.target.value)} required /></Field>
      <Field label="Permanent access token" hint={known ? "Already saved for this account. Leave it empty to use the saved one." : "From a system user in Meta Business settings, with the permissions whatsapp_business_messaging and whatsapp_business_management."}><input name="token" type="password" autoComplete="off" required={!known} /></Field>
      <Field label="App secret" hint="Only needed if your Meta app requires an app secret with every call."><input name="appSecret" type="password" autoComplete="off" /></Field>
      <p className="small soft">Both are stored encrypted and never shown again.</p>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      <div><button className="btn primary" disabled={s.busy}>{s.busy ? "Asking Meta…" : "Check with Meta"}</button></div>
    </form>
  );
}

export function SenderTest() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState<{ id: string } | null>(null);
  const [s, set] = useState<{ busy?: boolean; error?: string }>({});
  const send = () => call<{ id: string }>("POST", "platform/login-sender/test", { phone });
  if (sent) return <CodeStep phone={phone} first={sent} send={send} onBack={() => setSent(null)} submit="Confirm" check={async (id, code) => { await call("POST", "platform/login-sender/test/verify", { id, code }); setSent(null); router.refresh(); }} />;
  return (
    <form className="stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      setChecked(true);
      if (s.busy || numberProblem(phone)) return;
      set({ busy: true });
      try { setSent(await send()); set({}); } catch (x) { set({ error: messageOf(x) }); }
    }}>
      <MobileField label="Your own mobile number" value={phone} onChange={(v) => { setPhone(v); setChecked(false); }} check={checked} />
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      <div><button className="btn primary" disabled={s.busy}>{s.busy ? "Sending…" : "Send a test code"}</button></div>
    </form>
  );
}
