import Link from "next/link";
import { ActionButton, Modal, Nav, type NavItem, SelectNav, Side } from "@/components/client";
import { AddMobileNote } from "@/components/mobile";
import { Logo } from "@/components/ui";
import { MODULES, type ModuleKey } from "@/lib/modules";
import { db } from "@/server/db";
import { adminPath, env, onLocalhost } from "@/server/env";
import { pageCtx } from "@/server/page";
import { codeMode } from "@/server/services/login-codes";
import { supportWaiting } from "@/server/services/support";

export default async function Shell({ children }: { children: React.ReactNode }) {
  const c = await pageCtx();
  const o = { organisationId: c.orgId };
  const mode = c.user.phone || (c.user.isPlatformAdmin && !onLocalhost()) ? null : await codeMode();
  const [help, review, unread, overdue, notes, orgs, org] = await Promise.all([
    c.user.isPlatformAdmin ? supportWaiting() : 0,
    db.cardScan.count({ where: { ...o, status: { in: ["NEEDS_REVIEW", "FAILED"] } } }),
    db.whatsAppConversation.count({ where: { ...o, isAssistant: false, resolvedAt: null, unreadCount: { gt: 0 } } }),
    db.task.count({ where: { ...o, ownerId: c.userId, status: { in: ["OPEN", "IN_PROGRESS"] }, dueAt: { lt: new Date() } } }),
    db.notification.findMany({ where: { ...o, userId: c.userId }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.membership.findMany({ where: { userId: c.userId, status: "ACTIVE", organisation: { suspendedAt: null } }, include: { organisation: { select: { id: true, name: true } } } }),
    db.organisation.findUniqueOrThrow({ where: { id: c.orgId }, select: { deletionRequestedAt: true } }),
  ]);
  const fresh = notes.filter((n) => !n.readAt).length;
  const extra: NavItem[] = (Object.keys(MODULES) as ModuleKey[]).filter((k) => c.org.features[k]).map((k) => ({ href: MODULES[k].href, label: MODULES[k].name }));
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <Side>
        <Link href="/" className="logo"><Logo />{env().APP_NAME}</Link>
        <Nav
          groups={[
            { items: [{ href: "/", label: "Today" }, { href: "/scans", label: "Card scans", count: review }, { href: "/contacts", label: "Contacts" }, { href: "/tasks", label: "Follow-ups", count: overdue }, { href: "/inbox", label: "WhatsApp inbox", count: unread }, { href: "/profile", label: "My profile" }] },
            { title: "Manage", items: [{ href: "/templates", label: "Templates" }, { href: "/reports", label: "Reports" }, { href: "/team", label: "Team" }, { href: "/settings", label: "Settings" }] },
            ...(extra.length ? [{ title: "Extras", items: extra }] : []),
            ...(c.user.isPlatformAdmin ? [{ title: "Service", items: [{ href: adminPath(), label: "Super admin", count: help }] }] : []),
          ]}
        />
      </Side>
      <div>
        <header className="top">
          <form action="/contacts" role="search"><input name="ask" type="search" placeholder="Find people, for example: hot leads in Pune" aria-label="Search contacts" /></form>
          <span className="grow" />
          {orgs.length > 1 ? <SelectNav label="Workspace" action="me/workspace" value={c.orgId} options={orgs.map((m) => m.organisation)} /> : <span className="small soft clip org" style={{ maxWidth: 180 }}>{c.org.name}</span>}
          <Modal className="btn sm" title="Notifications" label={<>Alerts {fresh > 0 && <span className="count" aria-label={`${fresh} unread`}>{fresh}</span>}</>}>
            {notes.length ? (
              <>
                <ul className="plain stack">
                  {notes.map((n) => <li key={n.id} className="stack-s"><span className={n.readAt ? "" : "strong"}>{n.href ? <Link href={n.href}>{n.title}</Link> : n.title}</span><span className="small soft">{n.body ? `${n.body}. ` : ""}{c.when(n.createdAt)}</span></li>)}
                </ul>
                {fresh > 0 && <ActionButton to="me/notifications/read">Mark all as read</ActionButton>}
              </>
            ) : <p className="soft">Nothing yet. Reminders and assignments appear here.</p>}
          </Modal>
          <ActionButton to="auth/signout" next="/signin">Sign out</ActionButton>
        </header>
        {env().TEST_PROVIDER_BASE_URL && <p className="note bad" role="alert" style={{ borderRadius: 0 }}>Test mode: calls to outside services go to a local stand-in, so nothing here reaches real people. Remove TEST_PROVIDER_BASE_URL to use the real services.</p>}
        {!c.user.phone && mode !== "off" && <AddMobileNote />}
        {org.deletionRequestedAt && <p className="note bad" style={{ borderRadius: 0 }}>This workspace will be deleted for good on {c.day(new Date(org.deletionRequestedAt.getTime() + 7 * 86400_000))}. An owner can cancel this in <Link href="/settings/privacy">Settings</Link>.</p>}
        <main id="main" className="main">{children}</main>
      </div>
    </div>
  );
}
