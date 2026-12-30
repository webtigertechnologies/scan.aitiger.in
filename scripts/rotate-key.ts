// Re-encrypts stored access with the current ENCRYPTION_KEY. Set the old key as ENCRYPTION_KEY_PREVIOUS first.
// Usage in Docker: docker compose exec web node dist/rotate-key.js
import { decrypt, encrypt } from "../src/server/crypto";
import { db } from "../src/server/db";

let done = 0;
const again = (v: string | null, context: string) => (v ? (done++, encrypt(decrypt(v, context), context)) : v);

for (const c of await db.whatsAppConnection.findMany({ where: { tokenEnc: { not: null } } })) await db.whatsAppConnection.update({ where: { id: c.id }, data: { tokenEnc: again(c.tokenEnc, `wa-token:${c.organisationId}:${c.wabaId}`) } });
for (const c of await db.whatsAppConnection.findMany({ where: { appSecretEnc: { not: null } } })) await db.whatsAppConnection.update({ where: { id: c.id }, data: { appSecretEnc: again(c.appSecretEnc, `wa-app-secret:${c.organisationId}:${c.wabaId}`) } });
for (const p of await db.whatsAppAsset.findMany({ where: { pinEnc: { not: null } } })) await db.whatsAppAsset.update({ where: { id: p.id }, data: { pinEnc: again(p.pinEnc, `wa-pin:${p.id}`) } });
for (const g of await db.integrationConnection.findMany({ where: { OR: [{ accessTokenEnc: { not: null } }, { refreshTokenEnc: { not: null } }] } })) {
  const context = `oauth:${g.organisationId}:${g.provider}`;
  await db.integrationConnection.update({ where: { id: g.id }, data: { accessTokenEnc: again(g.accessTokenEnc, context), refreshTokenEnc: again(g.refreshTokenEnc, context) } });
}
for (const w of await db.webhookEndpoint.findMany()) await db.webhookEndpoint.update({ where: { id: w.id }, data: { secretEnc: again(w.secretEnc, `webhook:${w.organisationId}`)! } });
for (const m of await db.mailbox.findMany()) await db.mailbox.update({ where: { id: m.id }, data: { secretEnc: again(m.secretEnc, `mailbox:${m.organisationId}:${m.userId}`)! } });
for (const p of await db.platformApp.findMany()) await db.platformApp.update({ where: { id: p.id }, data: { secretEnc: again(p.secretEnc, `platform-app:${p.id}`)! } });
for (const s of await db.loginSender.findMany()) await db.loginSender.update({ where: { id: s.id }, data: { tokenEnc: again(s.tokenEnc, "login-sender:token")!, appSecretEnc: again(s.appSecretEnc, "login-sender:app-secret") } });
console.log(`Re-encrypted ${done} stored values. ENCRYPTION_KEY_PREVIOUS can now be emptied.`);
await db.$disconnect();
process.exit(0);
