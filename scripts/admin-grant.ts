// Lets a person manage the shared event directory and review referral rewards.
// Usage: npm run admin:grant -- person@example.com [--revoke]
import { db } from "../src/server/db";

const [email, flag] = process.argv.slice(2);
if (!email) {
  console.error("Usage: npm run admin:grant -- person@example.com [--revoke]");
  process.exit(1);
}
const r = await db.user.updateMany({ where: { email: email.toLowerCase(), deletedAt: null }, data: { isPlatformAdmin: flag !== "--revoke" } });
console.log(r.count ? `${email} is ${flag === "--revoke" ? "no longer" : "now"} a server administrator.` : `No account uses ${email}.`);
await db.$disconnect();
process.exit(r.count ? 0 : 1);
