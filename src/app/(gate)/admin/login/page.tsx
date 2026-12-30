import { redirect } from "next/navigation";
import { ActionForm } from "@/components/client";
import { Field } from "@/components/ui";
import { currentAdmin } from "@/server/auth/session";
import { adminPath } from "@/server/env";

export const metadata = { title: "Administrator sign-in", robots: { index: false, follow: false } };
/** The super admin's own way in. Nobody else uses an email address or a password. */
export default async function Page() {
  if (await currentAdmin()) redirect(adminPath());
  return (
    <div className="stack-l">
      <h2 className="gate-title">Administrator sign-in</h2>
      <ActionForm to="auth/admin" submit="Sign in" busy="Signing in…" next={adminPath()}>
        <Field label="Email"><input name="email" type="email" autoComplete="username" autoFocus required maxLength={200} /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required maxLength={200} /></Field>
      </ActionForm>
    </div>
  );
}
