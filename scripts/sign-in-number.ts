// Sets up the number saved under Card scanning for the sign-in codes too, so that nobody has to enter its access token again.
// If the template names a support contact, that is the same number. The panel can change it.
// Usage: npm run sign-in-number                          shows what Meta allows, changes nothing
//        npm run sign-in-number -- --text               also shows the wording of the templates for codes
//        npm run sign-in-number -- --save [template]     saves it. A test code still has to arrive before it can be started in the panel.
// It never prints the access.
import { graph } from "../src/server/adapters/meta/graph";
import { db } from "../src/server/db";
import { AppError } from "../src/server/errors";
import { checkSender, getSenders, saveSender } from "../src/server/services/login-codes";
import { cardNumber, metaApp } from "../src/server/apps";

const [flag, wanted] = process.argv.slice(2);
async function run() {
  const card = await cardNumber();
  if (!card) return "No number is saved under Card scanning.";
  const access = { wabaId: card.wabaId, token: card.token, appSecret: card.appSecret ?? (await metaApp())?.appSecret };
  const found = await checkSender(access);
  const phone = found.phones.find((p) => p.id === card.phoneNumberId);
  console.log(`Number: ${phone ? `${phone.number}, ${phone.name ?? "no name"}, ${phone.ready ? "registered" : "NOT REGISTERED"}` : "not found at Meta"}`);
  for (const t of await graph.templates(card.wabaId, card.token, access.appSecret ?? null)) console.log(`Template: ${t.name} (${t.language}), ${t.category}, ${t.status}${found.templates.some((x) => x.name === t.name && x.language === t.language) ? ", can send codes" : ""}`);
  if (flag === "--text") for (const t of await graph.templates(card.wabaId, card.token, access.appSecret ?? null)) if (t.category.toUpperCase() === "AUTHENTICATION") console.log(JSON.stringify(t, null, 2));
  if (flag !== "--save") return null;
  const fits = found.templates.filter((t) => !wanted || t.name === wanted);
  if (fits.length !== 1) return fits.length ? "More than one template can send codes. Name one." : "No approved authentication template with one copy-code button.";
  const { live, draft } = await getSenders();
  if (live || draft?.testedAt) return "A tested number for sign-in codes is saved already. Nothing was changed.";
  const admins = await db.user.findMany({ where: { isPlatformAdmin: true, deletedAt: null }, select: { id: true } });
  if (admins.length !== 1) return "This needs exactly one server administrator, for the log.";
  await saveSender({ userId: admins[0]!.id }, { ...access, phoneNumberId: card.phoneNumberId, templateName: fits[0]!.name, templateLanguage: fits[0]!.language, supportContact: phone?.number });
  console.log(`Saved with the template ${fits[0]!.name} (${fits[0]!.language}). It is not in use until it is tested and started.`);
  return null;
}
const problem = await run().catch((e: unknown) => (e instanceof AppError ? e.message : `Failed: ${(e as Error).name}`));
if (problem) console.error(problem);
await db.$disconnect();
process.exit(problem ? 1 : 0);
