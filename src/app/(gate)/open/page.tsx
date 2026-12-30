import Link from "next/link";
import { ActionForm } from "@/components/client";
import { search } from "@/server/page";
import { peekLoginLink } from "@/server/services/accounts";
import { adminPath } from "@/server/env";

export const metadata = { title: "Sign in", referrer: "no-referrer" };
/** Opens a link made on the server. It asks first, so a preview of the link does not use it up. */
export default async function Page({ searchParams }: PageProps<"/open">) {
  const token = (await search(searchParams)).token ?? "";
  const row = await peekLoginLink(token);
  if (!row) return <div className="stack-l"><h2 className="gate-title">This link cannot be used</h2><p className="note bad">It has expired or was already used. Ask for a new one.</p><p><Link href="/signin">Go to sign in</Link></p></div>;
  return (
    <div className="stack-l">
      <h2 className="gate-title">Sign in as {row.user.name}</h2>
      <p>This link works once.</p>
      <ActionForm to="auth/link" extra={{ token }} submit="Sign in" next={row.user.phone ? "/" : row.user.isPlatformAdmin ? adminPath("/settings/sign-in") : "/settings/account"} />
    </div>
  );
}
