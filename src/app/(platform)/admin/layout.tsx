import Link from "next/link";
import { ActionButton, Nav, Side } from "@/components/client";
import { Logo } from "@/components/ui";
import { adminPath, env } from "@/server/env";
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
        <Link href={adminPath()} className="logo"><Logo />{env().APP_NAME}</Link>
        <Nav groups={[
          { title: "Super admin", items: [{ href: adminPath(), label: "Overview", exact: true }, { href: adminPath("/workspaces"), label: "Workspaces" }, { href: adminPath("/people"), label: "People" }, { href: adminPath("/plans"), label: "Plans" }, { href: adminPath("/settings"), label: "Settings" }, { href: adminPath("/support"), label: "Support", count: help }, { href: adminPath("/log"), label: "Admin log" }] },
          { title: "Your own work", items: [{ href: "/", label: "Back to my workspace" }] },
        ]} />
      </Side>
      <div>
        <header className="top">
          <span className="small soft org">You see names, counts and status here. Customers&apos; contacts, messages and files stay private to them. Support shows only what they wrote to you.</span>
          <span className="grow" />
          <span className="small soft clip org" style={{ maxWidth: 180 }}>{c.name}</span>
          <ActionButton to="auth/signout" next={adminPath("/login")}>Sign out</ActionButton>
        </header>
        <main id="main" className="main">{children}</main>
      </div>
    </div>
  );
}
