import type { ReactNode } from "react";
import { ActionButton, Copy } from "./client";
import { Badge, Card, Head, Tabs } from "./ui";
import { adminPath, env } from "@/server/env";

const TABS = { "": "Overview", cards: "Card scanning", whatsapp: "WhatsApp Business app", google: "Google", microsoft: "Microsoft", email: "Company email", "sign-in": "Sign-in codes (OTP)" } as const;
/** Frame of every tab in Super admin > Settings. */
export const SettingsTab = ({ at, sub, children }: { at: keyof typeof TABS; sub: string; children: ReactNode }) => (
  <>
    <Head title="Settings" sub={sub} />
    <Tabs label="Settings" items={(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => ({ href: adminPath(`/settings${k && `/${k}`}`), label: TABS[k], on: k === at }))} />
    <div className="stack-l narrow">{children}</div>
  </>
);

export const CopyLine = ({ text }: { text: string }) => <span className="row"><code>{text}</code><Copy text={text} /></span>;

type App = { from: "panel" | "env"; row: { updatedAt: Date; lastError: string | null; lastErrorAt: Date | null } | null } | null;
/** What is saved now, where it comes from, and a way to remove it. */
export function AppState({ app, id, title, when, used, problem = "The last email could not be sent", children }: { app: App; id: string; title: string; when: (d: Date) => string; used?: string; problem?: string; children?: ReactNode }) {
  if (!app) return null;
  return (
    <Card title={title} action={<Badge s={app.row?.lastError ? "ACTION_NEEDED" : "ACTIVE"} label={app.row?.lastError ? undefined : "In use"} />}>
      <dl className="facts">{children}<dt>Saved</dt><dd>{app.from === "env" ? "In the server's settings file. What you save here is used instead." : app.row && when(app.row.updatedAt)}</dd></dl>
      {app.row?.lastError && <p className="note bad">{problem}, {app.row.lastErrorAt && when(app.row.lastErrorAt)}: {app.row.lastError}</p>}
      {used && <p className="note warn">{used}</p>}
      {app.from === "panel" && <div><ActionButton className="btn danger" to={`platform/apps/${id}`} method="DELETE" confirm="Erase these settings from the server?">Remove</ActionButton></div>}
    </Card>
  );
}

/** The addresses to register differ between a copy on a computer and the public site. */
export const LocalNote = () => (["localhost", "127.0.0.1"].includes(new URL(env().APP_URL).hostname) ? <p className="note warn">This is the copy on your computer, so the addresses below start with {env().APP_URL}. The live site has its own addresses, and these settings have to be entered there again.</p> : null);
