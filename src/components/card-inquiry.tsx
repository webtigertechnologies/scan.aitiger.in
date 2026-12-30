"use client";
import { type FormEvent, useState } from "react";
import { call, formJson, messageOf } from "./client";
import { Field } from "./ui";

export function InquiryForm({ slug, owner, email, message }: { slug: string; owner: string; email: boolean; message: boolean }) {
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: boolean }>({});
  async function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (s.busy) return;
    const body = { ...formJson(e.currentTarget), kind: "inquiry" };
    set({ busy: true });
    await call("POST", `public/profiles/${slug}/inquiry`, body).then(() => set({ ok: true }), (x) => set({ error: messageOf(x) }));
  }
  if (s.ok) return <p className="note good" role="status">Sent. {owner} has your message and your number.</p>;
  return (
    <form className="stack" onSubmit={go}>
      <Field label="Your name"><input name="name" autoComplete="name" maxLength={100} required /></Field>
      <Field label="Mobile number"><input name="phone" type="tel" autoComplete="tel" maxLength={40} required /></Field>
      {email && <Field label="Email (optional)"><input name="email" type="email" autoComplete="email" /></Field>}
      {message && <Field label="Message (optional)"><textarea name="message" maxLength={1000} /></Field>}
      <div className="sr" aria-hidden="true"><input name="leave_empty" tabIndex={-1} autoComplete="off" /></div>
      <p className="small soft">Your details go to {owner}, who can contact you about this.</p>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      <button className="btn primary" disabled={s.busy}>{s.busy ? "Sending…" : "Send"}</button>
    </form>
  );
}
