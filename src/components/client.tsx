"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(message: string, public code: string, public details: unknown) {
    super(message);
  }
}
export async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const r = await fetch(`/api/v1/${path}`, { method, headers: body && !form ? { "content-type": "application/json" } : undefined, body: form ? body : body ? JSON.stringify(body) : undefined }).catch(() => {
    throw new ApiError("You appear to be offline. Check your connection and try again.", "offline", null);
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(data?.error?.message ?? "The server did not answer as expected. Try again.", data?.error?.code ?? "unknown", data?.error?.details);
  return data as T;
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Reads a form into JSON. `data-bool` inputs become true or false, and names ending in [] become lists. */
export function formJson(f: HTMLFormElement) {
  const out: Record<string, unknown> = {};
  for (const el of Array.from(f.elements) as HTMLInputElement[]) {
    if (!el.name || el.disabled || (el.type === "radio" && !el.checked)) continue;
    if (el.name.endsWith("[]")) {
      const k = el.name.slice(0, -2);
      out[k] ??= [];
      if (el.type !== "checkbox" || el.checked) (out[k] as string[]).push(el.value);
    } else if (el.type === "checkbox") out[el.name] = el.checked;
    else out[el.name] = el.value;
  }
  return out;
}

type FormProps = {
  to: string;
  method?: "POST" | "PATCH" | "PUT" | "DELETE";
  submit?: string;
  busy?: string;
  done?: string;
  /** Where to go afterwards. {key} is filled from the reply. */
  next?: string;
  files?: boolean;
  danger?: boolean;
  extra?: Record<string, unknown>;
  children?: ReactNode;
  className?: string;
  reset?: boolean;
  onDone?: (r: Record<string, unknown>) => void;
  /** Reshapes the values before they are sent. */
  transform?: (f: Record<string, unknown>) => Record<string, unknown>;
};
export function ActionForm({ to, method = "POST", submit = "Save", busy, done, next, files, danger, extra, children, className = "stack", reset, onDone, transform }: FormProps) {
  const router = useRouter();
  const [state, set] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  async function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state.busy) return;
    const f = e.currentTarget;
    set({ busy: true });
    try {
      const r = await call(method, to, files ? new FormData(f) : { ...(transform ?? ((x) => x))(formJson(f)), ...extra });
      if (reset) f.reset();
      set({ ok: done });
      onDone?.(r);
      if (next) router.push(next.replace(/\{(\w+)\}/g, (_, k) => String(r[k])));
      router.refresh();
    } catch (err) {
      set({ error: messageOf(err) });
    }
  }
  return (
    <form onSubmit={go} className={className}>
      {children}
      {state.error && <p className="note bad" role="alert">{state.error}</p>}
      {state.ok && <p className="note good" role="status">{state.ok}</p>}
      <div className="row">
        <button className={`btn ${danger ? "danger" : "primary"}`} disabled={state.busy}>{state.busy ? (busy ?? "Working…") : submit}</button>
      </div>
    </form>
  );
}

export function ActionButton({ to, method = "POST", body, children, confirm, className = "btn sm", next, done }: { to: string; method?: string; body?: unknown; children: ReactNode; confirm?: string; className?: string; next?: string; done?: string }) {
  const router = useRouter();
  const [s, set] = useState<{ busy?: boolean; error?: string; ask?: boolean; ok?: boolean }>({});
  async function go() {
    set({ busy: true });
    try {
      const r = await call(method, to, body ?? (method === "GET" ? undefined : {}));
      set({ ok: true });
      if (next) router.push(next.replace(/\{(\w+)\}/g, (_, k) => String(r[k])));
      router.refresh();
    } catch (e) {
      set({ error: messageOf(e) });
    }
  }
  if (s.ask) {
    return (
      <span className="row" role="group" aria-label="Confirm">
        <span className="small">{confirm}</span>
        <button type="button" className="btn sm danger" onClick={go} autoFocus>{children}</button>
        <button type="button" className="btn sm" onClick={() => set({})}>Cancel</button>
      </span>
    );
  }
  return (
    <span className="row">
      <button type="button" className={className} disabled={s.busy} onClick={() => (confirm ? set({ ask: true }) : go())}>{children}</button>
      {s.ok && done && <span className="small soft" role="status">{done}</span>}
      {s.error && <span className="small" style={{ color: "var(--bad)" }} role="alert">{s.error}</span>}
    </span>
  );
}

export function Modal({ label, title, children, className = "btn" }: { label: ReactNode; title: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => ref.current?.close(), []);
  return (
    <>
      <button type="button" className={className} onClick={() => { setOpen(true); ref.current?.showModal(); }}>{label}</button>
      <dialog ref={ref} aria-label={title} onClose={() => setOpen(false)}>
        {open && (
          <div className="stack">
            <div className="row between">
              <h2>{title}</h2>
              <button type="button" className="btn sm" onClick={close}>Close</button>
            </div>
            {children}
          </div>
        )}
      </dialog>
    </>
  );
}

/** Reloads the page's data on a timer while something is in progress and the tab is visible. */
export function AutoRefresh({ every = 3000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), every);
    return () => clearInterval(t);
  }, [every, router]);
  return null;
}

export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [ok, set] = useState<boolean | null>(null);
  return (
    <button type="button" className="btn sm" onClick={() => navigator.clipboard.writeText(text).then(() => set(true), () => set(false))}>
      {ok === null ? label : ok ? "Copied" : "Select and copy it by hand"}
    </button>
  );
}

/** `exact` items are current only on their own page, not on the pages below them. */
export type NavItem = { href: string; label: string; count?: number; exact?: boolean };
export function Nav({ groups }: { groups: { title?: string; items: NavItem[] }[] }) {
  const path = usePathname();
  return groups.map((g, i) => (
    <nav key={i} aria-label={g.title ?? "Main"}>
      {g.title && <span className="group">{g.title}</span>}
      {g.items.map((n) => (
        <Link key={n.href} href={n.href} aria-current={path === n.href || (n.href !== "/" && !n.exact && path.startsWith(`${n.href}/`)) ? "page" : undefined}>
          {n.label}
          {n.count ? <span className="count">{n.count > 99 ? "99+" : n.count}</span> : null}
        </Link>
      ))}
    </nav>
  ));
}
export function Side({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [at, setAt] = useState<string | null>(null);
  const open = at === path;
  return (
    <>
      <aside id="side" className={`side ${open ? "open" : ""}`}>
        {open && <button type="button" className="btn sm" onClick={() => setAt(null)}>Close menu</button>}
        {children}
      </aside>
      <button type="button" className="btn sm menu-btn" aria-controls="side" aria-expanded={open} onClick={() => setAt(path)}>Menu</button>
    </>
  );
}
export function SelectNav({ options, value, label, action }: { options: { id: string; name: string }[]; value: string; label: string; action: string }) {
  const router = useRouter();
  return (
    <select aria-label={label} defaultValue={value} style={{ width: "auto", maxWidth: 200 }} onChange={async (e) => { await call("POST", action, { organisationId: e.target.value }); router.push("/"); router.refresh(); }}>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
}
