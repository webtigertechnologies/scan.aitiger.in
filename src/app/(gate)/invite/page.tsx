import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/client";
import { words } from "@/components/ui";
import { currentSession } from "@/server/auth/session";
import { loginName } from "@/lib/mobile";
import { AppError } from "@/server/errors";
import { search } from "@/server/page";
import { findInvite } from "@/server/services/accounts";

export const metadata = { title: "Join a workspace", referrer: "no-referrer" };
export default async function Page({ searchParams }: PageProps<"/invite">) {
  const token = (await search(searchParams)).token ?? "";
  let i;
  try {
    i = await findInvite(token);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    return <div className="stack-l"><h2>This invitation cannot be used</h2><p className="note bad">{e.message}</p><p><Link href="/signin">Go to sign in</Link></p></div>;
  }
  const s = await currentSession();
  if (!s) redirect(`/signup?invite=${encodeURIComponent(token)}`);
  return (
    <div className="stack-l">
      <h2 style={{ fontSize: "1.5rem" }}>Join {i.organisation.name}</h2>
      <p>You are invited as {words(i.role).toLowerCase()}. You are signed in as {loginName(s.user)}.</p>
      {s.user.email === i.email ? <ActionForm to="auth/accept-invite" extra={{ token }} submit="Join workspace" next="/" /> : <p className="note warn">This invitation is for {i.email}. Sign out, open the link again and create an account with that address, or sign in with it.</p>}
    </div>
  );
}
