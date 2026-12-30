import { distanceKm, geocode, mapsConfigured } from "../adapters/maps";
import { db } from "../db";
import { badRequest, notConfigured } from "../errors";
import { log } from "../logger";

/** About one kilometre. Nothing more exact is stored. */
const km1 = (n: number) => Math.round(n * 100) / 100;

/** Looks up places slowly, and only for workspaces that agreed to it. */
export async function geocodePending() {
  if (!mapsConfigured()) return;
  const rows = await db.contact.findMany({
    where: { archivedAt: null, geocodedAt: null, addresses: { some: { city: { not: null } } }, organisation: { suspendedAt: null, mapConsentAt: { not: null }, features: { path: ["nearby"], equals: true } } },
    include: { addresses: true },
    take: 60,
  });
  for (const c of rows) {
    const a = c.addresses[0]!;
    // City level is enough for this feature, so the street address stays here.
    const p = await geocode([a.city, a.region, a.country].filter(Boolean).join(", ")).catch((err) => (log.warn({ err }, "geocoding failed"), undefined));
    if (p === undefined) return;
    await db.contact.update({ where: { id: c.id }, data: { geocodedAt: new Date(), latitude: p && km1(p.lat), longitude: p && km1(p.lng) } });
    await new Promise((r) => setTimeout(r, 1100));
  }
}

export async function nearby(orgId: string, place: string, km: number) {
  if (!mapsConfigured()) throw notConfigured("A map service is not set up on this server.");
  const org = await db.organisation.findUniqueOrThrow({ where: { id: orgId } });
  if (!org.mapConsentAt) throw badRequest("Turn on location lookup for this workspace first.");
  const centre = await geocode(place);
  if (!centre) throw badRequest(`"${place}" was not found.`);
  const [rows, pending] = await Promise.all([
    db.contact.findMany({ where: { organisationId: orgId, archivedAt: null, latitude: { not: null } }, select: { id: true, name: true, company: true, latitude: true, longitude: true, addresses: { select: { city: true } } } }),
    db.contact.count({ where: { organisationId: orgId, archivedAt: null, geocodedAt: null, addresses: { some: { city: { not: null } } } } }),
  ]);
  const hits = rows.map((c) => ({ id: c.id, name: c.name, company: c.company, city: c.addresses[0]?.city ?? null, km: Math.round(distanceKm(centre, { lat: c.latitude!, lng: c.longitude! })) })).filter((c) => c.km <= km).sort((a, b) => a.km - b.km);
  return { hits, pending };
}
