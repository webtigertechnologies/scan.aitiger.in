import Link from "next/link";
import { ActionForm } from "@/components/client";
import { Field } from "@/components/ui";
import { search } from "@/server/page";

export const metadata = { title: "Sign in" };
export default async function Page({ searchParams }: PageProps<"/signin">) {
  const s = await search(searchParams);
  return (
    <div className="stack-l">
      <h2 style={{ fontSize: "1.5rem" }}>Sign in</h2>
      {s.reset && <p className="note good">Your password is changed. Sign in with the new one.</p>}
      <ActionForm to="auth/signin" submit="Sign in" next={s.invite ? `/invite?token=${encodeURIComponent(s.invite)}` : "/"}>
        <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
      </ActionForm>
      <p className="small"><Link href="/forgot">Forgot your password?</Link></p>
      <p className="small">New here? <Link href={s.invite ? `/signup?invite=${encodeURIComponent(s.invite)}` : "/signup"}>Create an account</Link></p>
    </div>
  );
}
