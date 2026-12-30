import Link from "next/link";
import { MobileSignIn } from "@/components/mobile";
import { env } from "@/server/env";
import { search } from "@/server/page";
import { codeMode } from "@/server/services/login-codes";

export const metadata = { title: "Sign in" };
export default async function Page({ searchParams }: PageProps<"/signin">) {
  const s = await search(searchParams);
  if ((await codeMode()) === "off") return <NotOpen />;
  return (
    <div className="stack-l">
      <MobileSignIn title="Sign in or create an account" signup={env().SIGNUP_ENABLED} referral={s.ref} />
      {!env().SIGNUP_ENABLED && <p className="small soft">New accounts are by invitation only.</p>}
    </div>
  );
}

/** Before the company number is connected, no code can be sent to anyone. */
export const dynamic = "force-dynamic";
function NotOpen() {
  return <div className="stack-l"><h2 className="gate-title">Sign-in is not open yet</h2><p className="note warn">Codes are sent on WhatsApp, and the number that sends them is not connected yet. Please come back later.</p><p className="small"><Link href="/signin">Try again</Link></p></div>;
}
