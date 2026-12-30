import type { Metadata } from "next";
import { headers } from "next/headers";
import { currentSession } from "@/server/auth/session";
import { env } from "@/server/env";
import { countVisit, type PublicCard } from "@/server/services/cards";
import { CardClicks, VisitorForm } from "./card-visitor";
import { CardView } from "./card-view";
import { Logo } from "./ui";

const media = (slug: string) => (id: string) => `/api/v1/public/profiles/${slug}/media/${id}`;

/** What WhatsApp and others show when someone shares the link. */
export function cardMeta(p: PublicCard | null): Metadata {
  if (!p) return { title: "Not found" };
  const { card: c } = p;
  const title = c.name;
  const description = [c.title, c.business.name].filter(Boolean).join(", ") || `Contact details of ${c.name}`;
  return { title: { absolute: title }, description, openGraph: { title, description, images: c.photoId ? [`${env().APP_URL}${media(p.slug)(c.photoId)}`] : [] } };
}
export async function PublicCardPage({ p, hint }: { p: PublicCard; hint?: string }) {
  const h = await headers();
  const viewer = (await currentSession())?.userId ?? null;
  if (!h.get("next-router-prefetch")) await countVisit(p, { agent: h.get("user-agent") ?? "", referer: h.get("referer"), hint, viewer });
  return (
    <main className="dpage">
      {p.askVisitors && viewer !== p.userId && <VisitorForm slug={p.slug} owner={p.card.name} />}
      <CardClicks slug={p.slug}><CardView card={p.card} slug={p.slug} media={media(p.slug)} /></CardClicks>
      <p className="row small soft"><span className="mark"><Logo /></span>Made with {env().APP_NAME}</p>
    </main>
  );
}
