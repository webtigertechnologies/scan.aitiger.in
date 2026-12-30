import Link from "next/link";
import { MobileSignIn } from "@/components/mobile";
import { SignUpForm } from "@/components/signup";
import { search } from "@/server/page";
import { findInvite } from "@/server/services/accounts";
import { AppError } from "@/server/errors";
import { env } from "@/server/env";
import { codeMode } from "@/server/services/login-codes";

export const metadata = { title: "Create an account" };
export default async function Page({ searchParams }: PageProps<"/signup">) {
  const s = await search(searchParams);
  let invite: { email: string; org: string } | null = null;
  let problem: string | null = null;
  if (s.invite) {
    try {
      const i = await findInvite(s.invite);
      invite = { email: i.email, org: i.organisation.name };
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      problem = e.message;
    }
  }
  if (!invite && !env().SIGNUP_ENABLED) problem = "Sign-up is closed on this server. Ask a workspace administrator for an invitation.";
  const mobile = !s.invite && !problem && (await codeMode()) !== "off";
  const ref = s.ref ? `&ref=${encodeURIComponent(s.ref)}` : "";
  if (mobile && s.by !== "email") {
    return (
      <div className="stack-l">
        <MobileSignIn title="Create an account" signup referral={s.ref} />
        <p className="small"><Link href={`/signup?by=email${ref}`}>Use an email and password instead</Link></p>
        <p className="small">Already have an account? <Link href="/signin">Sign in</Link></p>
      </div>
    );
  }
  return (
    <div className="stack-l">
      <h2 className="gate-title">{invite ? `Join ${invite.org}` : "Create an account"}</h2>
      {problem ? <p className="note bad">{problem}</p> : <SignUpForm invite={invite} token={s.invite} referral={s.ref} />}
      {mobile && <p className="small"><Link href={`/signup${ref.replace("&", "?")}`}>Use your mobile number instead</Link></p>}
      <p className="small">Already have an account? <Link href={s.invite ? `/signin?invite=${encodeURIComponent(s.invite)}` : "/signin"}>Sign in</Link></p>
    </div>
  );
}
