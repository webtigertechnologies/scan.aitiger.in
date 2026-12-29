import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Logo } from "@/components/ui";
import { publicProfile } from "@/server/api/routes/modules";
import { db } from "@/server/db";

const load = cache(publicProfile);
export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  const p = await load((await params).slug);
  return { title: p?.name ?? "Not found" };
}
export default async function Page({ params }: PageProps<"/p/[slug]">) {
  const p = await load((await params).slug);
  if (!p) notFound();
  await db.digitalProfile.update({ where: { id: p.id }, data: { views: { increment: 1 } } });
  const links = p.links as { label: string; url: string }[];
  const ext = { target: "_blank", rel: "noreferrer noopener nofollow" };
  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "40px 18px" }} className="stack-l">
      <div className="card stack" style={{ clipPath: "polygon(0 0, calc(100% - 30px) 0, 100% 30px, 100% 100%, 0 100%)" }}>
        <div><h1>{p.name}</h1><p>{p.headline}</p><p className="soft">{p.company}</p></div>
        {p.bio && <p className="pre">{p.bio}</p>}
        <dl className="facts">{p.phone && <><dt>Phone</dt><dd><a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>{p.phone}</a></dd></>}{p.email && <><dt>Email</dt><dd><a href={`mailto:${p.email}`}>{p.email}</a></dd></>}{p.website && <><dt>Website</dt><dd><a href={p.website} {...ext}>{p.website.replace(/^https:\/\//, "")}</a></dd></>}</dl>
        {p.services.length > 0 && <div><h2>Services</h2><ul>{p.services.map((s) => <li key={s}>{s}</li>)}</ul></div>}
        <div className="row"><a className="btn primary" href={`/api/v1/public/profiles/${p.slug}/vcard`}>Save contact</a>{p.videoUrl && <a className="btn" href={p.videoUrl} {...ext}>Watch video</a>}{links.map((l) => <a key={l.url} className="btn" href={l.url} {...ext}>{l.label}</a>)}</div>
      </div>
      <p className="row small soft"><span style={{ width: 22, background: "var(--brand)", borderRadius: 4 }}><Logo /></span>Made with {process.env.APP_NAME || "Cardloop"}</p>
    </main>
  );
}
