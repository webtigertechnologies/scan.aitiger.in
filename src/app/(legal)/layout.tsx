import Link from "next/link";
import { appName, LegalLinks } from "@/components/legal";
import { Logo } from "@/components/ui";

/** Public pages. They must open without signing in, because Meta, Google and people without an account read them. */
export default function Legal({ children }: { children: React.ReactNode }) {
  return (
    <div className="legal">
      <header><div><Link className="logo" href="/"><Logo />{appName()}</Link></div></header>
      <main>{children}</main>
      <footer><nav aria-label="Legal"><LegalLinks /></nav></footer>
    </div>
  );
}
