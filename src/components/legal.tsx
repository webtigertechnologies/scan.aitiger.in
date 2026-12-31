import Link from "next/link";
import type { ReactNode } from "react";
import { COMPANY, LEGAL_PAGES, LEGAL_UPDATED } from "@/lib/company";

export const appName = () => process.env.APP_NAME || "AITIGER";
const Missing = ({ what }: { what: string }) => <mark>[{what} to be added]</mark>;
export const CompanyName = () => COMPANY.name || <Missing what="company name" />;
export const Address = () => COMPANY.address || <Missing what="company address" />;
export const Court = () => COMPANY.court || <Missing what="city" />;
export const Email = ({ subject }: { subject?: string }) => (COMPANY.email ? <a href={`mailto:${COMPANY.email}${subject ? `?subject=${encodeURIComponent(subject)}` : ""}`}>{COMPANY.email}</a> : <Missing what="contact email" />);

export const LegalLinks = () => <>{LEGAL_PAGES.map((p) => <Link key={p.href} href={p.href}>{p.label}</Link>)}</>;

export const LegalPage = ({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) => (
  <article>
    <h1>{title}</h1>
    <p className="soft">Last updated {LEGAL_UPDATED}</p>
    <div className="lead">{intro}</div>
    {children}
    <h2 id="contact">Contact</h2>
    <p><CompanyName /><br /><Address /><br />Email: <Email /></p>
  </article>
);
