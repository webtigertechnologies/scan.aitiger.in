import Link from "next/link";
import type { ReactNode } from "react";
import { Head } from "./ui";
import { adminPath } from "@/server/env";

/** Small line drawings, 20 by 20. */
const ICONS = {
  mail: "M2.5 4.5h15v11h-15zM2.5 5.5l7.5 5 7.5-5",
  selfie: "M4 5.5h2.5L8 3.5h4l1.5 2H16a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 16 16.5H4A1.5 1.5 0 0 1 2.5 15V7A1.5 1.5 0 0 1 4 5.5zM10 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  sheet: "M3.5 3h13v14h-13zM3.5 7.5h13M3.5 12h13M8.5 3v14",
  calendar: "M3 4.5h14v12.5H3zM3 8.5h14M7 2.5v3.5M13 2.5v3.5",
  people: "M7.5 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 17c0-3 2.5-5 5.5-5s5.5 2 5.5 5M13 4a2.7 2.7 0 0 1 0 5M15 12.5c1.9.7 3 2.3 3 4.5",
  file: "M5 2.5h6.5L15.5 6.5v11H5zM11.5 2.5v4h4M10.2 9v5.5M7.7 12l2.5 2.5 2.5-2.5",
  chat: "M3 17l1.2-3.5A7 7 0 1 1 7 16z",
  bell: "M5 14V9a5 5 0 0 1 10 0v5l1.5 1.5h-13zM8.5 17.5h3",
  link: "M8.5 11.5l3-3M7 9L5 11a3 3 0 0 0 4 4l2-2M13 11l2-2a3 3 0 0 0-4-4L9 7",
  card: "M2.5 4.5h12l3 3v8h-15zM5.5 9.5h5M5.5 12.5h7",
  copies: "M6.5 6.5h11v8h-11zM13.5 6.5v-3h-11v8h4",
  tag: "M3 3h7l7 7-7 7-7-7zM6.5 6.5v.1",
  text: "M4 5h12M10 5v11M7.5 16h5",
  globe: "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM2.5 10h15M10 2.5c4.5 4.5 4.5 10.5 0 15M10 2.5c-4.5 4.5-4.5 10.5 0 15",
  sun: "M10 6.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6L16 16M16 4l-1.4 1.4M5.4 14.6L4 16",
  user: "M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 17.5c0-3.7 3-6 7-6s7 2.3 7 6",
  chart: "M3 17h14M5.5 14V9.5M10 14V4M14.5 14V7",
  inbox: "M3 11.5L5 4h10l2 7.5V16H3zM3 11.5h4l1 2h4l1-2h4",
  hand: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 9v5M10 6.3v.1",
  lock: "M4.5 9h11v8h-11zM7 9V6.5a3 3 0 0 1 6 0V9",
  spark: "M10 2.5l1.8 5.2 5.2 1.8-5.2 1.8L10 16.5l-1.8-5.2L3 9.5l5.2-1.8z",
  gauge: "M3.5 14.5a7 7 0 1 1 13 0M10 12l3-4",
  gear: "M4 6h12M4 14h12M7.5 4v4M12.5 12v4",
  team: "M10 8.5a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4zM5 16.5c0-3 2-5 5-5s5 2 5 5M3.5 11a2 2 0 1 1 1-3.7M16.5 11a2 2 0 1 0-1-3.7",
} as const;
export type IconName = keyof typeof ICONS;
const Icon = ({ name }: { name: IconName }) => <span className="ico" aria-hidden="true"><svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round"><path d={ICONS[name]} /></svg></span>;

export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="card flush"><div className="card-head"><h2>{title}</h2></div><ul className="plain">{children}</ul></section>
);
/** One line of the Settings page. With `href` the whole line opens its own page. */
export function Row({ icon, title, sub, status, href, children }: { icon: IconName; title: string; sub: ReactNode; status?: ReactNode; href?: string; children?: ReactNode }) {
  const text = <span className="grow stack-s" style={{ gap: 1 }}><span className="strong">{title}</span><span className="small soft">{sub}</span></span>;
  if (!href) return <li className="setrow"><Icon name={icon} />{text}{children}</li>;
  return <li><Link className="setrow" href={href}><Icon name={icon} />{text}{status && <span className="setstate">{status}</span>}<svg className="go" viewBox="0 0 8 14" width="8" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M1 1l6 6-6 6" /></svg></Link></li>;
}

/** Shown where a customer would connect, until an administrator has entered the company's app. */
export const NotOpen = ({ what, tab, admin }: { what: string; tab: string; admin: boolean }) => <p className="note warn">{what} is not open yet.{admin ? <> You run this app, so you can <Link href={adminPath(`/settings/${tab}`)}>set it up in Super admin</Link>.</> : " The people who run this app still have to switch it on."}</p>;

/** Frame of every page below Settings. */
export const SubPage = ({ title, sub, action, children, wide }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; wide?: boolean }) => (
  <div className={`stack-l ${wide ? "" : "narrow"}`}>
    <div className="stack-s"><Link className="small back" href="/settings">Back to Settings</Link><Head title={title} sub={sub}>{action}</Head></div>
    {children}
  </div>
);
