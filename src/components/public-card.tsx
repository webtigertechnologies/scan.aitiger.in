import type { Metadata } from "next";
import { db } from "@/server/db";
import { env } from "@/server/env";
import type { PublicCard } from "@/server/services/cards";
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
export async function PublicCardPage({ p }: { p: PublicCard }) {
  await db.digitalProfile.updateMany({ where: { id: p.id }, data: { views: { increment: 1 } } });
  return (
    <main className="dpage">
      <CardView card={p.card} slug={p.slug} media={media(p.slug)} />
      <p className="row small soft"><span className="mark"><Logo /></span>Made with {env().APP_NAME}</p>
    </main>
  );
}
