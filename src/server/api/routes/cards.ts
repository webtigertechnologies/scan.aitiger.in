import { z } from "zod";
import { vcard } from "@/lib/vcard";
import { clientIp, currentSession } from "../../auth/session";
import { db } from "../../db";
import { env } from "../../env";
import { AppError, badRequest, forbidden, notFound } from "../../errors";
import { withinLimit } from "../../redis";
import { cardInput, cardMedia, checkDomain, countClick, inquiryInput, myCard, publicCard, publicCardByHost, receiveInquiry, removeDomain, saveCard, saveCardMedia, setDomain, setPublished } from "../../services/cards";
import { readUpload } from "../../services/files";
import { api, open } from "../router";

// The card belongs to the person, not the workspace's data, so every role may edit its own.
const OWN = { role: "VIEWER" } as const;
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/, "Use 3 to 40 letters, numbers or hyphens.");

api.get("profile", {}, async ({ ctx }) => {
  const { slug, published, views, card, domain } = await myCard(ctx);
  return { slug, published, views, card, domain: domain && { host: domain.host, verified: Boolean(domain.verifiedHost), pointsHere: domain.pointsHere, problem: domain.problem } };
});
api.put("profile", { ...OWN, body: z.object({ slug, card: cardInput }) }, async ({ ctx, body }) => ({ slug: body.slug, card: await saveCard(ctx, body.slug, body.card) }));
api.post("profile/publish", { ...OWN, body: z.object({ published: z.boolean() }) }, ({ ctx, body }) => setPublished(ctx, body.published));
api.post("profile/media", { ...OWN, rawBody: true, limit: 20 }, async ({ ctx, req }) => {
  const { file, form } = await readUpload(req);
  if (!file) throw badRequest("Choose a file.");
  return { id: (await saveCardMedia(ctx, file, String(form.get("use")))).id };
});
api.put("profile/domain", { ...OWN, limit: 20, body: z.object({ host: z.string().max(300) }) }, ({ ctx, body }) => setDomain(ctx, body.host));
api.post("profile/domain/check", { ...OWN, limit: 10 }, ({ ctx }) => checkDomain(ctx));
api.del("profile/domain", OWN, ({ ctx }) => removeDomain(ctx));

api.post("profile/ask-visitors", { ...OWN, body: z.object({ on: z.boolean() }) }, async ({ ctx, body }) => {
  await db.digitalProfile.update({ where: { id: (await myCard(ctx)).id }, data: { askVisitors: body.on } });
});
api.post("profile/enquiries/read", { ...OWN, body: z.object({ id: z.string().optional() }) }, async ({ ctx, body }) => {
  await db.profileInquiry.updateMany({ where: { profile: { organisationId: ctx.orgId, userId: ctx.userId }, readAt: null, ...(body.id ? { id: body.id } : {}) }, data: { readAt: new Date() } });
});

// ───────── Public ─────────
/** Only the card's own page may write, on the app's address or on the card's own domain. */
function ownPage(p: Awaited<ReturnType<typeof load>>, req: Request) {
  const from = req.headers.get("origin");
  if (from !== new URL(env().APP_URL).origin && !(p.domain?.verifiedHost && from === `https://${p.domain.verifiedHost}`)) throw forbidden("This request came from another site.");
}
const load = async (s: string) => {
  const p = await publicCard(s);
  if (!p) throw notFound("Card");
  return p;
};
open.get("public/profiles/:slug/vcard", {}, async ({ params }) => {
  const { slug: s, card: c } = await load(params.slug!);
  const body = vcard({
    name: c.name, company: c.business.name, title: c.title, website: c.website || c.business.website,
    phones: [...new Set([c.phone, c.whatsapp, c.business.phone].filter(Boolean))], emails: [...new Set([c.email, c.business.email].filter(Boolean))],
    address: { line: c.business.address, city: c.city, region: c.region, country: c.country },
  });
  return new Response(body, { headers: { "content-type": "text/vcard; charset=utf-8", "content-disposition": `attachment; filename="${s}.vcf"` } });
});
open.get("public/profiles/:slug/media/:id", {}, async ({ params, req }) => cardMedia(await load(params.slug!), params.id!, req.headers.get("range")));
open.post("public/profiles/:slug/inquiry", { external: true, body: inquiryInput.extend({ kind: z.enum(["inquiry", "visitor"]).default("inquiry"), leave_empty: z.string().max(200).default("") }) }, async ({ params, body, req }) => {
  const p = await load(params.slug!);
  ownPage(p, req);
  const ip = await clientIp();
  const fine = (ip === "direct" || (await withinLimit(`inquiry:ip:${ip}`, 5, 600))) && (await withinLimit(`inquiry:card:${p.id}`, 60, 3600));
  if (!fine) throw new AppError(429, "rate_limited", "Too many messages were sent. Try again later.");
  // People cannot see this field. Whoever fills it in is a robot, and is not told.
  if (body.leave_empty) return;
  await receiveInquiry(p, body, body.kind);
});
open.post("public/profiles/:slug/click", { external: true, body: z.object({ name: z.string().max(60) }) }, async ({ params, body, req }) => {
  const p = await load(params.slug!);
  ownPage(p, req);
  const ip = await clientIp();
  // Too many is not an error to the visitor. The extra ones are just not counted.
  if ((ip !== "direct" && !(await withinLimit(`click:ip:${ip}`, 60, 60))) || !(await withinLimit(`click:card:${p.id}`, 600, 60))) return;
  await countClick(p, body.name, { agent: req.headers.get("user-agent") ?? "", viewer: (await currentSession())?.userId ?? null });
});
/** Caddy asks this before it gets a certificate for a domain it does not know. */
open.get("public/domains/check", { query: z.object({ domain: z.string().max(253) }) }, async ({ query }) => {
  if (!(await publicCardByHost(query.domain))) throw notFound("Domain");
});
