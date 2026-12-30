import Link from "next/link";
import { ActionForm } from "@/components/client";
import { MobileSignIn } from "@/components/mobile";
import { Field } from "@/components/ui";
import { env } from "@/server/env";
import { search } from "@/server/page";
import { codeMode } from "@/server/services/login-codes";

export const metadata = { title: "Sign in" };
export default async function Page({ searchParams }: PageProps<"/signin">) {
  const s = await search(searchParams);
  const mobile = (await codeMode()) !== "off";
  // Invitations and password resets belong to an email address.
  if (mobile && s.by !== "email" && !s.invite && !s.reset) {
    return (
      <div className="stack-l">
        <MobileSignIn title="Sign in or create an account" signup={env().SIGNUP_ENABLED} referral={s.ref} />
        <p className="small"><Link href="/signin?by=email">Sign in with email and password</Link></p>
      </div>
    );
  }
  return (
    <div className="stack-l">
      <h2 className="gate-title">Sign in</h2>
      {s.reset && <p className="note good">Your password is changed. Sign in with the new one.</p>}
      <ActionForm to="auth/signin" submit="Sign in" next={s.invite ? `/invite?token=${encodeURIComponent(s.invite)}` : "/"}>
        <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
      </ActionForm>
      <p className="small"><Link href="/forgot">Forgot your password?</Link></p>
      {mobile && !s.invite && <p className="small"><Link href="/signin">Sign in with your mobile number</Link></p>}
      <p className="small">New here? <Link href={s.invite ? `/signup?invite=${encodeURIComponent(s.invite)}` : "/signup"}>Create an account</Link></p>
    </div>
  );
}
