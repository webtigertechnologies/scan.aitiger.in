import Link from "next/link";
import { NearbySearch } from "@/components/admin";
import { Head } from "@/components/ui";
import { mapsConfigured } from "@/server/adapters/maps";
import { db } from "@/server/db";
import { moduleCtx } from "@/server/page";

export const metadata = { title: "Nearby contacts" };
export default async function Page() {
  const c = await moduleCtx("nearby");
  const org = await db.organisation.findUniqueOrThrow({ where: { id: c.orgId } });
  return <><Head title="Nearby contacts" sub="Find your own contacts around a city before you travel." />{!mapsConfigured() ? <p className="note warn">No map service is set up on this server, so places cannot be looked up yet.</p> : !org.mapConsentAt ? <p className="note warn">An administrator has to allow city lookups in <Link href="/settings/workspace">Settings</Link> first.</p> : <NearbySearch />}</>;
}
