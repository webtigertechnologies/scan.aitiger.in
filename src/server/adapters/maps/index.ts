import { env } from "../../env";

export const mapsConfigured = () => env().MAPS_PROVIDER !== "none" && (env().MAPS_PROVIDER !== "google" || Boolean(env().MAPS_API_KEY));
export type Point = { lat: number; lng: number };

/** Replaceable geocoder. Only the place text is sent, never a name or a phone number. */
export async function geocode(place: string): Promise<Point | null> {
  const e = env();
  if (e.MAPS_PROVIDER === "google") {
    const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(place)}&key=${encodeURIComponent(e.MAPS_API_KEY ?? "")}`, { signal: AbortSignal.timeout(10_000) });
    const b = (await r.json()) as { status: string; results: { geometry: { location: Point } }[] };
    if (!["OK", "ZERO_RESULTS"].includes(b.status)) throw new Error(`Google Maps answered ${b.status}.`);
    return b.results[0]?.geometry.location ?? null;
  }
  if (e.MAPS_PROVIDER === "nominatim") {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`, { headers: { "user-agent": "Cardloop-CRM/0.1" }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`The map service answered ${r.status}.`);
    const [hit] = (await r.json()) as { lat: string; lon: string }[];
    return hit ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
  }
  return null;
}

export function distanceKm(a: Point, b: Point) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
