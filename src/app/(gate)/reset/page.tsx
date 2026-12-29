import { ActionForm } from "@/components/client";
import { Field } from "@/components/ui";
import { search } from "@/server/page";

export const metadata = { title: "Choose a new password", referrer: "no-referrer" };
export default async function Page({ searchParams }: PageProps<"/reset">) {
  const s = await search(searchParams);
  return (
    <div className="stack-l">
      <h2 style={{ fontSize: "1.5rem" }}>Choose a new password</h2>
      <ActionForm to="auth/reset" submit="Change password" next="/signin?reset=1" extra={{ token: s.token ?? "" }}>
        <Field label="New password" hint="At least 10 characters. You will be signed out everywhere."><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
      </ActionForm>
    </div>
  );
}
