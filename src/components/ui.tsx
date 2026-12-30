import Link from "next/link";
import type { ReactNode } from "react";

export const Logo = () => (
  <svg viewBox="0 0 28 28" aria-hidden="true">
    <path d="M3 6h16l6 6v11H3z" fill="#fff" />
    <path d="M19 6l6 6h-6z" fill="#f0a02f" />
    <path d="M7 14h8M7 18h12" stroke="#073f42" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const TONE: Record<string, string> = {
  CONNECTED: "good", AVAILABLE: "good", VERIFIED: "good", APPROVED: "good", DONE: "good", SAVED: "good", DELIVERED: "good", READ: "good", READY: "good", ACTIVE: "good", WON: "good", SENT: "good", GREEN: "good", PAID: "good",
  PENDING: "warn", LIMITED: "warn", NOT_VERIFIED: "warn", ACTION_NEEDED: "warn", NEEDS_REVIEW: "warn", WARM: "warn", YELLOW: "warn", UNKNOWN: "warn", PAUSED: "warn", IN_APPEAL: "warn", NOT_CONFIGURED: "warn", PENDING_REVIEW: "warn", HIGH: "warn",
  FAILED: "bad", BLOCKED: "bad", BANNED: "bad", FLAGGED: "bad", RESTRICTED: "bad", REJECTED: "bad", HOT: "bad", OVERDUE: "bad", SUSPENDED: "bad", DELETING: "warn", RED: "bad", BOUNCED: "bad", DISABLED: "bad", CANCELLED: "warn",
  QUEUED: "info", PROCESSING: "info", NEW: "info", IN_PROGRESS: "info", SENDING: "info", RUNNING: "info", COLD: "info",
};
export const words = (s: string) => {
  const t = s.toLowerCase().replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};
export const Badge = ({ s, label }: { s: string; label?: string }) => <span className={`badge ${TONE[s] ?? ""}`}>{label ?? words(s)}</span>;

export const Head = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <div className="row between">
    <div className="stack-s">
      <h1>{title}</h1>
      {sub && <p className="soft">{sub}</p>}
    </div>
    {children && <div className="row">{children}</div>}
  </div>
);
export const Card = ({ title, action, children, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) => (
  <section className={`card ${flush ? "flush" : "stack"}`}>
    {title && (
      <div className={`row between ${flush ? "card-head" : ""}`}>
        <h2>{title}</h2>
        {action}
      </div>
    )}
    {children}
  </section>
);
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="empty">
    <p>{children}</p>
    {action}
  </div>
);
export const Field = ({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: ReactNode; wide?: boolean }) => (
  <label className={`f ${wide ? "wide" : ""}`}>
    <span>{label}</span>
    {children}
    {hint && <span className="hint">{hint}</span>}
  </label>
);
export const Check = ({ name, children, on }: { name: string; children: ReactNode; on?: boolean }) => (
  <label className="check">
    <input type="checkbox" name={name} data-bool defaultChecked={on} />
    <span>{children}</span>
  </label>
);

export type Search = Record<string, string | undefined>;
export const qs = (s: Search, change: Search) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...s, ...change })) if (v) p.set(k, v);
  const t = p.toString();
  return t ? `?${t}` : "?";
};
export function Pager({ page, pages, total, search }: { page: number; pages: number; total: number; search: Search }) {
  if (pages <= 1) return null;
  return (
    <nav className="row between" aria-label="Pages">
      <span className="soft small">
        Page {page} of {pages}, {total} in total
      </span>
      <span className="row">
        {page > 1 && <Link className="btn sm" href={qs(search, { page: String(page - 1) })}>Previous</Link>}
        {page < pages && <Link className="btn sm" href={qs(search, { page: String(page + 1) })}>Next</Link>}
      </span>
    </nav>
  );
}
export const Tabs = ({ items, label }: { items: { href: string; label: string; on: boolean }[]; label: string }) => (
  <nav className="tabs" aria-label={label}>
    {items.map((i) => (
      <Link key={i.href} href={i.href} aria-current={i.on ? "page" : undefined}>
        {i.label}
      </Link>
    ))}
  </nav>
);
