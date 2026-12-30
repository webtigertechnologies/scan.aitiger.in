import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/client";
import { words } from "@/components/ui";
import { currentSession } from "@/server/auth/session";
import { MobileSignIn } from "@/components/mobile";
import { loginName, prettyMobile } from "@/lib/mobile";
import { AppError } from "@/server/errors";
import { search } from "@/server/page";
import { findInvite, isInvited } from "@/server/services/accounts";
import { codeMode } from "@/server/services/login-codes";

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
  if (!s) {
    if (!i.phone) return <div className="stack-l"><h2>This invitation cannot be used</h2><p className="note bad">It was made for an email address, and signing in now needs a mobile number. Ask for a new invitation for your number.</p></div>;
    if ((await codeMode()) === "off") redirect("/signin");
    return <div className="stack-l"><p>You are invited to join <strong>{i.organisation.name}</strong> with the number {prettyMobile(i.phone)}.</p><MobileSignIn title={`Join ${i.organisation.name}`} signup invite={{ token, org: i.organisation.name, ten: i.phone.slice(3) }} /></div>;
  }
  return (
    <div className="stack-l">
      <h2 style={{ fontSize: "1.5rem" }}>Join {i.organisation.name}</h2>
      <p>You are invited as {words(i.role).toLowerCase()}. You are signed in as {loginName(s.user)}.</p>
      {isInvited(i, s.user) ? <ActionForm to="auth/accept-invite" extra={{ token }} submit="Join workspace" next="/" /> : <p className="note warn">{i.phone ? `This invitation is for ${prettyMobile(i.phone)}. Sign out, open the link again and sign in with that number.` : "This invitation was made for another account\'s email address. Ask for a new one for your mobile number."}</p>}
    </div>
  );
}
