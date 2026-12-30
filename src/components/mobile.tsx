"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CODE_LENGTH, prettyMobile, RESEND_AFTER, tenDigits, toE164 } from "@/lib/mobile";
import { ApiError, call, formJson, messageOf } from "./client";
import { Field } from "./ui";

type Sent = { id: string; testCode?: string };

export function MobileField({ value, onChange, label = "Mobile number", focus }: { value: string; onChange: (v: string) => void; label?: string; focus?: boolean }) {
  return (
    <Field label={label}>
      <span className="mobile"><span aria-hidden="true">+91</span><input type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="10-digit number" aria-label={`${label}, 10 digits, India`} value={value} autoFocus={focus} required onChange={(e) => onChange(tenDigits(e.target.value) ?? e.target.value.replace(/\D/g, "").slice(0, 12))} /></span>
    </Field>
  );
}

/** The step after a code was sent: six boxes, sending again, and going back to the number. */
export function CodeStep({ phone, first, send, check, onBack, submit = "Verify and continue" }: { phone: string; first: Sent; send: () => Promise<Sent>; check: (id: string, code: string) => Promise<void>; onBack: () => void; submit?: string }) {
  const [sent, setSent] = useState(first);
  const [code, setCode] = useState("");
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  const [wait, setWait] = useState(first.testCode ? 0 : RESEND_AFTER);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  async function go(value: string) {
    if (s.busy) return;
    if (value.length !== CODE_LENGTH) return set({ error: `Enter all ${CODE_LENGTH} digits.` });
    set({ busy: true });
    try {
      await check(sent.id, value);
    } catch (e) {
      set({ error: messageOf(e) });
      setCode("");
      input.current?.focus();
    }
  }
  async function again() {
    set({ busy: true });
    try {
      setSent(await send());
      setCode("");
      setWait(RESEND_AFTER);
      set({ ok: "A new code is on its way." });
    } catch (e) {
      set({ error: messageOf(e) });
    }
  }
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void go(code); }}>
      <p>{sent.testCode ? "Enter the test code for" : "We sent a code on WhatsApp to"} <strong className="num">{prettyMobile(toE164(phone))}</strong>. <button type="button" className="linkish" onClick={onBack}>Change number</button></p>
      {sent.testCode && <p className="note warn">Test copy: nothing is sent on WhatsApp. Your code is <strong className="num">{sent.testCode}</strong>.</p>}
      <Field label="6-digit code">
        <span className="code">
          <input ref={input} inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} aria-invalid={s.error ? true : undefined} onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
            setCode(v);
            if (v.length === CODE_LENGTH) void go(v);
          }} />
          <span aria-hidden="true">{Array.from({ length: CODE_LENGTH }, (_, i) => <b key={i} className={i === Math.min(code.length, CODE_LENGTH - 1) ? "at" : undefined}>{code[i] ?? ""}</b>)}</span>
        </span>
      </Field>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      {s.ok && <p className="note good" role="status">{s.ok}</p>}
      <button className="btn primary" disabled={s.busy}>{s.busy ? "Checking…" : submit}</button>
      <p className="small soft">No code? {wait > 0 ? <>You can ask for another in <span className="num">{wait}</span> seconds.</> : <button type="button" className="linkish" disabled={s.busy} onClick={again}>Send it again</button>}</p>
    </form>
  );
}

/** Mobile number, then the code, then a name for people who are new. */
export function MobileSignIn({ signup, referral, title }: { signup: boolean; referral?: string; title: string }) {
  const router = useRouter();
  const zone = useSyncExternalStore(() => () => undefined, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "Asia/Kolkata");
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [ticket, setTicket] = useState("");
  const [s, set] = useState<{ busy?: boolean; error?: string }>({});
  const send = () => call<Sent>("POST", "auth/code", { phone });
  const enter = () => { router.push("/"); router.refresh(); };
  async function start(e: FormEvent) {
    e.preventDefault();
    if (s.busy) return;
    if (!tenDigits(phone)) return set({ error: "Enter a 10-digit Indian mobile number." });
    set({ busy: true });
    try {
      setSent(await send());
      set({});
    } catch (x) {
      set({ error: messageOf(x) });
    }
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (s.busy) return;
    const f = formJson(e.currentTarget);
    set({ busy: true });
    try {
      await call("POST", "auth/code/signup", { ...f, ticket, timezone: zone, referralCode: referral });
      enter();
    } catch (x) {
      if (x instanceof ApiError && x.code === "ticket_expired") { setTicket(""); setSent(null); }
      set({ error: messageOf(x) });
    }
  }
  const error = s.error && <p className="note bad" role="alert">{s.error}</p>;
  if (ticket) {
    return (
      <>
        <h2 className="gate-title">Welcome. What is your name?</h2>
        {signup ? (
          <form className="stack" onSubmit={create}>
            <p><strong className="num">{prettyMobile(toE164(phone))}</strong> is confirmed. It is new here, so this makes a new account.</p>
            <Field label="Your name"><input name="name" autoComplete="name" autoFocus required maxLength={100} /></Field>
            <Field label="Company or team name" hint="Optional. Leave it empty to work on your own."><input name="workspace" autoComplete="organization" maxLength={100} /></Field>
            {error}
            <button className="btn primary" disabled={s.busy}>{s.busy ? "Creating…" : "Create account"}</button>
            <p className="small soft">Already have an account with an email? Sign in with your email below, then add this number under Settings, My account.</p>
          </form>
        ) : <p className="note warn">No account uses {prettyMobile(toE164(phone))}, and sign-up is closed on this server. If you have an account with an email, sign in with it and add this number under Settings, My account.</p>}
      </>
    );
  }
  return (
    <>
      <h2 className="gate-title">{sent ? "Enter the code" : title}</h2>
      {sent ? (
        <CodeStep phone={phone} first={sent} send={send} onBack={() => setSent(null)} check={async (id, code) => {
          const r = await call<{ ticket?: string }>("POST", "auth/code/verify", { id, code });
          if (r.ticket) setTicket(r.ticket);
          else enter();
        }} />
      ) : (
        <form className="stack" onSubmit={start}>
          <MobileField value={phone} onChange={setPhone} focus />
          {error}
          <button className="btn primary" disabled={s.busy}>{s.busy ? "Sending…" : "Continue"}</button>
          <p className="small soft">We send a 6-digit code to this number on WhatsApp.</p>
        </form>
      )}
    </>
  );
}

/** In My account: add, change or remove the number that signs this person in. */
export function MyMobile({ current, hasPassword }: { current: string | null; hasPassword: boolean }) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  const send = () => call<Sent>("POST", "me/phone", { phone, ...(hasPassword ? { password } : {}) });
  async function run(f: () => Promise<unknown>, ok?: string) {
    set({ busy: true });
    try {
      await f();
      set({ ok });
    } catch (e) {
      set({ error: messageOf(e) });
    }
  }
  if (sent) {
    return <CodeStep phone={phone} first={sent} send={send} onBack={() => setSent(null)} submit="Save number" check={async (id, code) => {
      await call("POST", "me/phone/verify", { id, code });
      setSent(null); setPhone(""); setPassword("");
      set({ ok: "Saved. You can now sign in with this number." });
      router.refresh();
    }} />;
  }
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      if (!tenDigits(phone)) return set({ error: "Enter a 10-digit Indian mobile number." });
      void run(async () => setSent(await send()));
    }}>
      <p>{current ? <>You sign in with <strong className="num">{prettyMobile(current)}</strong>.</> : "Add your number to sign in with a code on WhatsApp instead of your password. Your email keeps working too."}</p>
      <div className="fields">
        <MobileField label={current ? "New mobile number" : "Mobile number"} value={phone} onChange={setPhone} />
        {hasPassword && <Field label="Your password"><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
      </div>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      {s.ok && <p className="note good" role="status">{s.ok}</p>}
      <div className="row">
        <button className="btn primary" disabled={s.busy}>Send code</button>
        {current && hasPassword && <button type="button" className="btn danger" disabled={s.busy} onClick={() => (password ? run(async () => { await call("POST", "me/phone/remove", { password }); setPassword(""); router.refresh(); }, "Removed. Sign in with your email from now on.") : set({ error: "Enter your password first." }))}>Remove number</button>}
      </div>
    </form>
  );
}
