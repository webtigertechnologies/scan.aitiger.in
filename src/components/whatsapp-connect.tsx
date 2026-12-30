"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { call, formJson, messageOf } from "./client";
import { Field } from "./ui";

/** Asks Meta again when the page is opened and the last answer is old. */
export function KeepFresh({ id, last }: { id: string; last: number }) {
  const router = useRouter();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || Date.now() - last < 15 * 60_000) return;
    asked.current = true;
    // A refusal by Meta is stored by the server, so the page shows it after the refresh.
    call("POST", `whatsapp/connections/${id}/check`).catch(() => undefined).finally(() => router.refresh());
  }, [id, last, router]);
  return null;
}

type Phone = { id: string; number: string; name: string | null; ready: boolean };

export function ManualSetup() {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [phones, setPhones] = useState<Phone[]>([]);
  const [s, set] = useState<{ busy?: "find" | "save"; error?: string }>({});
  async function find() {
    // Only the access is needed to ask for the numbers, so the number's own field is left out of the check.
    const need = Array.from(form.current!.querySelectorAll<HTMLInputElement>("input[data-access]"));
    if (!need.every((i) => i.reportValidity())) return;
    set({ busy: "find" });
    try {
      const { appId, appSecret, wabaId, token } = formJson(form.current!);
      const r = await call<{ phones: Phone[] }>("POST", "whatsapp/manual/numbers", { appId, appSecret, wabaId, token });
      setPhones(r.phones);
      set(r.phones.length ? {} : { error: "Meta accepted the access, but this account has no phone number. Add one in WhatsApp Manager first." });
    } catch (e) {
      set({ error: messageOf(e) });
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (s.busy) return;
    set({ busy: "save" });
    try {
      const r = await call<{ status: string }>("POST", "whatsapp/manual", formJson(e.currentTarget));
      router.push(`/settings/whatsapp?whatsapp=${r.status}`);
      router.refresh();
    } catch (x) {
      set({ error: messageOf(x) });
    }
  }
  const again = () => setPhones([]);
  const number = { inputMode: "numeric" as const, pattern: "\\s*\\d{5,30}\\s*", title: "A long number", autoComplete: "off", required: true };
  return (
    <form ref={form} className="stack" onSubmit={save}>
      <div className="fields">
        <Field label="App ID" hint="In your Meta app, under App settings, Basic."><input name="appId" data-access {...number} onChange={again} /></Field>
        <Field label="App secret" hint="On the same page. It proves that a message really comes from Meta."><input name="appSecret" data-access type="password" autoComplete="off" required onChange={again} /></Field>
      </div>
      <Field label="WhatsApp Business Account ID" hint="In your Meta app, under WhatsApp, API setup."><input name="wabaId" data-access {...number} onChange={again} /></Field>
      <Field label="Access token" hint="Use a permanent token of a system user, with whatsapp_business_messaging and whatsapp_business_management. The temporary one from API setup stops after a day."><input name="token" data-access type="password" autoComplete="off" required onChange={again} /></Field>
      <div className="row end">
        <div className="grow">
          <Field label="Phone number ID">
            {phones.length ? <select name="phoneNumberId">{phones.map((p) => <option key={p.id} value={p.id}>{p.number}{p.name ? `, ${p.name}` : ""} ({p.id})</option>)}</select> : <input name="phoneNumberId" {...number} />}
          </Field>
        </div>
        <button type="button" className="btn" disabled={Boolean(s.busy)} onClick={find}>{s.busy === "find" ? "Asking Meta…" : "Fetch from Meta"}</button>
      </div>
      <details><summary>The number has a two-step PIN</summary><Field label="Two-step PIN" hint="Six digits. Needed only if the number is not registered on the platform yet and already has a PIN."><input name="pin" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="off" /></Field></details>
      <p className="small soft">The secret and the token are checked with Meta, stored encrypted and never shown again.</p>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      <div><button className="btn primary" disabled={Boolean(s.busy)}>{s.busy === "save" ? "Checking with Meta…" : "Save and connect"}</button></div>
    </form>
  );
}
