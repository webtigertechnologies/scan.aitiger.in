// Sets the password a server administrator signs in with, on the administrators' own page. It signs them out everywhere.
// Usage: echo 'the password' | npm run admin:password -- <email>
// The password is read from standard input, so it does not show in the process list.
import { text } from "node:stream/consumers";
import { hashPassword } from "../src/server/crypto";
import { db } from "../src/server/db";
import { adminPath, env } from "../src/server/env";

const email = process.argv[2]?.toLowerCase();
const password = email ? (await text(process.stdin)).replace(/\r?\n$/, "") : "";
if (!email || password.length < 8) {
  console.error("Usage: echo 'the password' | npm run admin:password -- <email>\nThe password needs at least 8 characters.");
  process.exit(1);
}
const user = await db.user.findFirst({ where: { email, deletedAt: null, isPlatformAdmin: true } });
if (user) {
  const passwordHash = await hashPassword(password);
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { passwordHash } }),
    db.session.deleteMany({ where: { userId: user.id } }),
    db.platformLog.create({ data: { action: "admin.password_set", targetId: user.id, label: email } }),
  ]);
}
console.log(user ? `Saved. ${email} signs in at ${env().APP_URL}${adminPath("/login")}` : `No server administrator uses ${email}. Run admin-grant first.`);
await db.$disconnect();
process.exit(user ? 0 : 1);
