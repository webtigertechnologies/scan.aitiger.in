import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { cardMeta, PublicCardPage } from "@/components/public-card";
import { publicCard } from "@/server/services/cards";

const load = cache(publicCard);
export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  return cardMeta(await load((await params).slug));
}
export default async function Page({ params, searchParams }: PageProps<"/p/[slug]">) {
  const p = await load((await params).slug);
  if (!p) notFound();
  return <PublicCardPage p={p} hint={String((await searchParams).s ?? "")} />;
}
