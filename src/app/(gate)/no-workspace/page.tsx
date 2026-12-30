import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionButton, ActionForm } from "@/components/client";
import { currentAdmin, currentSession, myWorkspaces } from "@/server/auth/session";
import { adminPath } from "@/server/env";

export const metadata = { title: "No workspace" };
export default async function Page() {
  if (!(await currentSession())) redirect("/signin");
  const mine = await myWorkspaces();
  const locked = mine.filter((o) => o.suspendedAt);
  const usable = mine.filter((o) => !o.suspendedAt);
  return (
    <div className="stack-l">
      {locked.length ? <h2>{locked.length === 1 ? `${locked[0]!.name} is suspended` : "Your workspaces are suspended"}</h2> : <h2>{usable.length ? "Choose a workspace" : "You are not in any workspace"}</h2>}
      {locked.map((o) => <p key={o.id} className="note warn">{locked.length > 1 && <strong>{o.name}: </strong>}{o.suspendedReason}</p>)}
      {locked.length > 0 && <p>Nothing has been deleted. Messages are not sent while a workspace is suspended. Contact the people who run this service to have it reopened.</p>}
      {!mine.length && <p>Your access may have been turned off. Ask an administrator to invite you again, or sign out and create a new account.</p>}
      {usable.length > 0 && <ul className="plain stack">{usable.map((o) => <li key={o.id} className="row between"><span className="strong">{o.name}</span><ActionButton to="me/workspace" body={{ organisationId: o.id }} next="/">Open</ActionButton></li>)}</ul>}
      {(await currentAdmin()) && <p><Link href={adminPath()}>Super admin</Link></p>}
      <ActionForm to="auth/signout" submit="Sign out" next="/signin" />
    </div>
  );
}
