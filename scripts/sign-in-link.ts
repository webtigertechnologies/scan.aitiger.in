// Makes a link that signs in one existing person, once, within 15 minutes. For someone who cannot get a code on WhatsApp.
// Usage: npm run sign-in-link -- <email or 10-digit mobile number>
//        npm run sign-in-link -- <10-digit mobile number> "Full Name"   makes the account first, for a new server
// Whoever opens the link is signed in as that person, so give it to nobody else.
import { loginName, tenDigits, toE164 } from "../src/lib/mobile";
import { createOrg } from "../src/server/services/accounts";
import { hashToken, randomToken } from "../src/server/crypto";
import { db } from "../src/server/db";
import { env } from "../src/server/env";

const [who, name] = process.argv.slice(2);
if (!who) {
  console.error("Usage: npm run sign-in-link -- <email or 10-digit mobile number>");
  process.exit(1);
}
const ten = tenDigits(who);
let user = await db.user.findFirst({ where: { ...(ten ? { phone: toE164(ten) } : { email: who.toLowerCase() }), deletedAt: null } });
if (!user && ten && name) {
  user = await db.$transaction(async (tx) => {
    const made = await tx.user.create({ data: { name, phone: toE164(ten) } });
    await createOrg(tx, made.id, `${name}'s workspace`, "INDIVIDUAL", made.timezone);
    return made;
  });
}
if (user) {
  const token = randomToken();
  await db.$transaction([
    db.loginLink.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 15 * 60_000) } }),
    db.platformLog.create({ data: { action: "person.link_made", targetId: user.id, label: loginName(user) } }),
  ]);
  console.log(`Signs in ${user.name}, once, within 15 minutes:\n${env().APP_URL}/open?token=${token}`);
} else console.log(`No account uses ${who}.`);
await db.$disconnect();
process.exit(user ? 0 : 1);
