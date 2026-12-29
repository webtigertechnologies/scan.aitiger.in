/**
 * Fictional demo data. Names are invented, addresses use the reserved .example
 * domain, and phone numbers come from ranges kept for fiction. Nothing here is
 * marked as sent, synced or connected.
 */
import { randomBytes } from "node:crypto";
import { db } from "../src/server/db";
import { hashPassword } from "../src/server/services/accounts";
import { buildMethods } from "../src/server/services/contacts";

if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
  console.error("Demo data is not added in production. Set ALLOW_DEMO_SEED=true to do it anyway.");
  process.exit(1);
}
if (await db.user.findUnique({ where: { email: "asha@demo.example" } })) {
  console.log("The demo workspace already exists, so nothing was changed.");
  process.exit(0);
}
const password = process.env.DEMO_PASSWORD || randomBytes(9).toString("base64url");
const passwordHash = await hashPassword(password);
const user = (name: string, email: string) => db.user.create({ data: { name, email, passwordHash } });
const [asha, ravi] = [await user("Asha Demo", "asha@demo.example"), await user("Ravi Demo", "ravi@demo.example")];
const org = await db.organisation.create({ data: { name: "Demo Trading Co", kind: "TEAM", memberships: { create: [{ userId: asha.id, role: "OWNER" }, { userId: ravi.id, role: "MEMBER" }] } } });
const o = { organisationId: org.id };
const day = 86400_000;

const people = [
  ["Priya Sharma", "Example Foods", "Head of Partnerships", "+442079460101", "Pune", "HOT", "Food Expo", ["distributor", "west"], "Wants the distributor price list. Prefers calls after 4 pm."],
  ["Daniel Okafor", "Okafor Packaging", "Founder", "+442079460102", "Lagos", "WARM", "Food Expo", ["packaging"], "Asked for samples of the recyclable pouch."],
  ["Mei Tanaka", "Tanaka Tea Imports", "Buyer", "+12025550103", "Osaka", "NEW", "Food Expo", ["buyer"], "Looking for a second supplier before the spring season."],
  ["Lukas Weber", "Weber Kältetechnik", "Sales Director", "+442079460104", "Hamburg", "COLD", "Cold Chain Days", ["cold-chain"], "Not buying this year. Check back in the autumn."],
  ["Fatima Noor", "Noor Logistics", "Operations Manager", "+12025550105", "Dubai", "WON", "Cold Chain Days", ["logistics"], "Signed the pilot. Introduce the operations team."],
  ["Arjun Mehta", "Mehta Spices", "Owner", "+442079460106", "Mumbai", "HOT", "Referral", ["distributor"], "Introduced by Fatima. Ready to place a trial order."],
] as const;
const ids: string[] = [];
for (const [i, [name, company, title, phone, city, leadStatus, event, tags, note]] of people.entries()) {
  const ownerId = i % 2 ? ravi.id : asha.id;
  const email = `${name.split(" ")[0]!.toLowerCase()}@${company.toLowerCase().replace(/[^a-z]+/g, "")}.example`;
  const at = new Date(Date.now() - (i * 2 + 1) * day);
  const c = await db.contact.create({
    data: {
      ...o, name, company, title, leadStatus, event, ownerId, createdById: ownerId, createdAt: at, website: `https://${email.split("@")[1]}`,
      methods: { create: buildMethods([phone], [email], "IN").map((m) => ({ ...m, organisationId: org.id })) },
      addresses: { create: { ...o, city } },
      notes: { create: { ...o, body: note, authorId: ownerId, createdAt: at } },
      activity: { create: { ...o, actorId: ownerId, type: "contact", summary: "Contact added", createdAt: at } },
    },
  });
  for (const t of tags) {
    const tag = await db.tag.upsert({ where: { organisationId_name: { organisationId: org.id, name: t } }, create: { ...o, name: t }, update: {} });
    await db.contactTag.create({ data: { contactId: c.id, tagId: tag.id } });
  }
  ids.push(c.id);
}
const tasks: [string, number, number, string][] = [["Send Priya the distributor price list", 0, 3 / 24, asha.id], ["Ship pouch samples to Daniel", 1, -1, ravi.id], ["Call Arjun about the trial order", 5, 1, asha.id], ["Introduce the operations team to Fatima", 4, 3, ravi.id]];
for (const [title, who, days, ownerId] of tasks) {
  const dueAt = new Date(Date.now() + days * day);
  await db.task.create({ data: { ...o, title, contactId: ids[who], ownerId, createdById: asha.id, dueAt, history: { create: { actorId: asha.id, change: "Created" } }, ...(days > 0 ? { reminders: { create: { ...o, userId: ownerId, remindAt: dueAt } } } : {}) } });
}
console.log(`Demo workspace ready.\n  Sign in as asha@demo.example (owner) or ravi@demo.example (member)\n  Password: ${password}`);
await db.$disconnect();
process.exit(0);
