import { redirect } from "next/navigation";
import { search } from "@/server/page";

/** Signing in and signing up are the same step. Older links to this address, such as referral links, go on working. */
export default async function Page({ searchParams }: PageProps<"/signup">) {
  const s = await search(searchParams);
  if (s.invite) redirect(`/invite?token=${encodeURIComponent(s.invite)}`);
  redirect(s.ref ? `/signin?ref=${encodeURIComponent(s.ref)}` : "/signin");
}
