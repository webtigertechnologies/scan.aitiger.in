import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { cardMeta, PublicCardPage } from "@/components/public-card";
import { publicCardByHost } from "@/server/services/cards";

/** Where `proxy.ts` sends visitors who arrive on a person's own domain. */
const load = cache(publicCardByHost);
export async function generateMetadata({ params }: PageProps<"/d/[host]">): Promise<Metadata> {
  return cardMeta(await load(decodeURIComponent((await params).host)));
}
export default async function Page({ params, searchParams }: PageProps<"/d/[host]">) {
  const p = await load(decodeURIComponent((await params).host));
  if (!p) notFound();
  return <PublicCardPage p={p} hint={String((await searchParams).s ?? "")} />;
}
