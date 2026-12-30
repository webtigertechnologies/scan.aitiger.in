"use client";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CODE_LENGTH, numberProblem, prettyMobile, RESEND_AFTER, tenDigits, toE164 } from "@/lib/mobile";
import { ApiError, call, formJson, messageOf } from "./client";
import { Field } from "./ui";

type Sent = { id: string; test?: boolean; testCode?: string };

/** Takes digits only, ten at most, and says what is wrong. `check` shows a problem even before the person leaves the field. */
export function MobileField({ value, onChange, label = "Mobile number", focus, check }: { value: string; onChange: (v: string) => void; label?: string; focus?: boolean; check?: boolean }) {
  const [left, setLeft] = useState(false);
  const [refused, setRefused] = useState("");
  const wrongStart = value !== "" && !/^[6-9]/.test(value);
  const problem = refused || (check || (left && value) || wrongStart ? numberProblem(value) : null);
  function change(typed: string) {
    const digits = typed.replace(/\D/g, "");
    // A number pasted with +91 or 0 in front, or with spaces, is understood.
    const whole = tenDigits(typed);
    const next = whole ?? digits.slice(0, 10);
    setRefused(whole ? "" : /\D/.test(typed) ? "Only numbers can be entered here." : digits.length > 10 ? "A mobile number has only 10 digits." : "");
    setLeft(false);
    onChange(next);
  }
  return (
    <div className="stack-s">
      <Field label={label}>
        <span className="mobile"><span aria-hidden="true">+91</span><input type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="10-digit number" aria-label={`${label}, 10 digits, India`} aria-invalid={problem ? true : undefined} value={value} autoFocus={focus} onChange={(e) => change(e.target.value)} onBlur={() => { setLeft(true); setRefused(""); }} /></span>
      </Field>
      {problem && <p className="small bad-hint" role="alert">{problem}</p>}
    </div>
  );
}

/** The step after a code was sent: six boxes, sending again, and going back to the number. */
export function CodeStep({ phone, first, send, check, onBack, submit = "Verify and continue" }: { phone: string; first: Sent; send: () => Promise<Sent>; check: (id: string, code: string) => Promise<void>; onBack: () => void; submit?: string }) {
  const [sent, setSent] = useState(first);
  const [code, setCode] = useState("");
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  const [wait, setWait] = useState(first.test ? 0 : RESEND_AFTER);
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
      <p>{sent.test ? "Enter the test code for" : "We sent a code on WhatsApp to"} <strong className="num">{prettyMobile(toE164(phone))}</strong>. <button type="button" className="linkish" onClick={onBack}>Change number</button></p>
      {sent.test && <p className="note warn">{sent.testCode ? <>Test copy: nothing is sent on WhatsApp. Your code is <strong className="num">{sent.testCode}</strong>.</> : "Test period: nothing is sent on WhatsApp. Use the test code you were given."}</p>}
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

type Invite = { token: string; org: string; ten: string };
/** Mobile number, then the code, then a name for people who are new. */
export function MobileSignIn({ signup, referral, title, invite }: { signup: boolean; referral?: string; title: string; invite?: Invite }) {
  const router = useRouter();
  const zone = useSyncExternalStore(() => () => undefined, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "Asia/Kolkata");
  const [phone, setPhone] = useState(invite?.ten ?? "");
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [ticket, setTicket] = useState("");
  const [s, set] = useState<{ busy?: boolean; error?: string }>({});
  const send = () => call<Sent>("POST", "auth/code", { phone });
  const enter = (to = "/") => { router.push(to); router.refresh(); };
  async function start(e: FormEvent) {
    e.preventDefault();
    if (s.busy) return;
    setChecked(true);
    if (numberProblem(phone)) return set({});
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
      await call("POST", "auth/code/signup", { ...f, ticket, timezone: zone, inviteToken: invite?.token, referralCode: referral });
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
            <p><strong className="num">{prettyMobile(toE164(phone))}</strong> is confirmed. {invite ? `Your account joins ${invite.org}.` : "It is new here, so this makes a new account."}</p>
            <Field label="Your name"><input name="name" autoComplete="name" autoFocus required maxLength={100} /></Field>
            {!invite && <Field label="Company or team name" hint="Optional. Leave it empty to work on your own."><input name="workspace" autoComplete="organization" maxLength={100} /></Field>}
            {error}
            <button className="btn primary" disabled={s.busy}>{s.busy ? "Creating…" : "Create account"}</button>
          </form>
        ) : <p className="note warn">No account uses {prettyMobile(toE164(phone))}, and sign-up is closed. Ask a workspace administrator for an invitation.</p>}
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
          else enter(invite ? `/invite?token=${encodeURIComponent(invite.token)}` : "/");
        }} />
      ) : (
        <form className="stack" onSubmit={start} noValidate>
          <MobileField value={phone} onChange={(v) => { setPhone(v); setChecked(false); }} focus check={checked} />
          {error}
          <button className="btn primary" disabled={s.busy}>{s.busy ? "Sending…" : "Continue"}</button>
          <p className="small soft">We send a 6-digit code to this number on WhatsApp.</p>
        </form>
      )}
    </>
  );
}

/** In My account: add or change the number that signs this person in. */
export function MyMobile({ current, fresh }: { current: string | null; fresh: boolean }) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [s, set] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  const send = () => call<Sent>("POST", "me/phone", { phone });
  const about = current ? <p>You sign in with <strong className="num">{prettyMobile(current)}</strong>.</p> : <p className="note warn">Add your number now. It is the only way to sign in again.</p>;
  if (sent) {
    return <CodeStep phone={phone} first={sent} send={send} onBack={() => setSent(null)} submit="Save number" check={async (id, code) => {
      await call("POST", "me/phone/verify", { id, code });
      setSent(null); setPhone(""); setChecked(false);
      set({ ok: "Saved. Sign in with this number from now on." });
      router.refresh();
    }} />;
  }
  if (current && !fresh) return <div className="stack">{s.ok ? <p className="note good" role="status">{s.ok}</p> : about}<p className="small soft">To change it, sign out, sign in again and come back here within ten minutes. This protects your account.</p></div>;
  return (
    <form className="stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      setChecked(true);
      if (s.busy || numberProblem(phone)) return;
      set({ busy: true });
      try { setSent(await send()); set({}); } catch (x) { set({ error: messageOf(x) }); }
    }}>
      {about}
      <MobileField label={current ? "New mobile number" : "Mobile number"} value={phone} onChange={(v) => { setPhone(v); setChecked(false); }} check={checked} />
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      {s.ok && <p className="note good" role="status">{s.ok}</p>}
      <div><button className="btn primary" disabled={s.busy}>Send code</button></div>
    </form>
  );
}

/** Shown on every page to people whose account has no number yet. */
export const AddMobileNote = () => <p className="note warn" style={{ borderRadius: 0 }}>Signing in now works only with a mobile number. <Link href="/settings/account">Add yours now</Link>, or you cannot get back in after signing out.</p>;
