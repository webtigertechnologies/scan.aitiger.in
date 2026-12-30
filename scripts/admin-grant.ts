// Makes a person a server administrator: the super admin panel, the shared event directory and referral rewards.
// Usage: npm run admin:grant -- <email or 10-digit mobile number> [--revoke]
import { loginName, tenDigits, toE164 } from "../src/lib/mobile";
import { db } from "../src/server/db";

const [email, flag] = process.argv.slice(2);
if (!email || (flag && flag !== "--revoke")) {
  console.error("Usage: npm run admin:grant -- <email or 10-digit mobile number> [--revoke]");
  process.exit(1);
}
const on = flag !== "--revoke";
const ten = tenDigits(email);
const user = await db.user.findFirst({ where: { ...(ten ? { phone: toE164(ten) } : { email: email.toLowerCase() }), deletedAt: null } });
if (user && user.isPlatformAdmin !== on) {
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { isPlatformAdmin: on } }),
    db.platformLog.create({ data: { action: on ? "admin.granted" : "admin.revoked", targetId: user.id, label: loginName(user) } }),
  ]);
}
console.log(user ? `${email} is ${on ? "now" : "no longer"} a server administrator.` : `No account uses ${email}. Sign up with it first.`);
await db.$disconnect();
process.exit(user ? 0 : 1);
