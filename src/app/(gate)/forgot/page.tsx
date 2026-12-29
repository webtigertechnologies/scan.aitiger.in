import Link from "next/link";
import { ActionForm } from "@/components/client";
import { Field } from "@/components/ui";
import { emailConfigured } from "@/server/adapters/email";

export const metadata = { title: "Reset your password" };
export default function Page() {
  return (
    <div className="stack-l">
      <h2 style={{ fontSize: "1.5rem" }}>Reset your password</h2>
      {!emailConfigured() && <p className="note warn">This server cannot send email yet, so no link will arrive. Ask the person who runs it to add SMTP settings or to reset your password for you.</p>}
      <ActionForm to="auth/forgot" submit="Send reset link" done="If an account uses that address, a reset link is on its way.">
        <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
      </ActionForm>
      <p className="small"><Link href="/signin">Back to sign in</Link></p>
    </div>
  );
}
