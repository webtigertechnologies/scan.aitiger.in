import Link from "next/link";
import { ActionButton, Nav, Side } from "@/components/client";
import { Logo } from "@/components/ui";
import { env } from "@/server/env";
import { adminCtx } from "@/server/page";
import { supportWaiting } from "@/server/services/support";

export const metadata = { title: "Super admin" };
export default async function Shell({ children }: { children: React.ReactNode }) {
  const c = await adminCtx();
  const help = await supportWaiting();
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <Side>
        <Link href="/admin" className="logo"><Logo />{env().APP_NAME}</Link>
        <Nav groups={[
          { title: "Super admin", items: [{ href: "/admin", label: "Overview", exact: true }, { href: "/admin/workspaces", label: "Workspaces" }, { href: "/admin/people", label: "People" }, { href: "/admin/plans", label: "Plans" }, { href: "/admin/sign-in", label: "Mobile sign-in" }, { href: "/admin/support", label: "Support", count: help }, { href: "/admin/log", label: "Admin log" }] },
          { title: "Your own work", items: [{ href: "/", label: "Back to my workspace" }] },
        ]} />
      </Side>
      <div>
        <header className="top">
          <span className="small soft org">You see names, counts and status here. Customers&apos; contacts, messages and files stay private to them. Support shows only what they wrote to you.</span>
          <span className="grow" />
          <span className="small soft clip org" style={{ maxWidth: 180 }}>{c.name}</span>
          <ActionButton to="auth/signout" next="/signin">Sign out</ActionButton>
        </header>
        <main id="main" className="main">{children}</main>
      </div>
    </div>
  );
}
