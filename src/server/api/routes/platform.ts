import { z } from "zod";
import { deletePlan, getWorkspace, listLog, listPeople, listPlans, listWorkspaces, overview, reactivate, savePlan, setPlan, signOutPerson, suspend } from "../../services/platform";
import { checkSender, confirmTest, getSenders, removeSender, saveSender, startSender, testSender } from "../../services/login-codes";
import { billingInput, cardsAccess, cardsInput, checkCards, saveCards, saveVision, tryCard, visionInput, webhookState, emailWorkspace, getApps, googleInput, mailInput, metaInput, microsoftInput, removeApp, saveGoogle, saveMail, saveMeta, saveMicrosoft, testMail } from "../../services/platform-apps";
import { readUpload } from "../../services/files";
import { currentSession } from "../../auth/session";
import { AppError, badRequest } from "../../errors";
import { withinLimit } from "../../redis";
import { changeAdminPassword } from "../../services/accounts";
import { mobile, typedCode } from "./auth";
import { pageOf, paging, platform } from "../router";

const limit = (min: number) => z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number("Enter a whole number, or leave it empty.").int("Enter a whole number.").min(min).max(1_000_000_000).nullable());
const plan = z.object({ name: z.string().trim().min(1, "Enter a name.").max(60), maxMembers: limit(1), maxScans: limit(0), maxMessages: limit(0), isDefault: z.boolean().default(false) });
const q = z.string().max(200).optional();

platform.get("platform/overview", {}, overview);

platform.get("platform/workspaces", { query: paging.extend({ q, status: z.enum(["active", "suspended", "deleting"]).optional(), plan: z.string().max(100).optional() }) }, async ({ query }) => {
  const { rows, total } = await listWorkspaces(query, query);
  return pageOf(rows, total, query);
});
platform.get("platform/workspaces/:id", {}, ({ params }) => getWorkspace(params.id!));
platform.post("platform/workspaces/:id/suspend", { body: z.object({ reason: z.string().trim().min(1, "Say why. The workspace's people see this.").max(300) }) }, ({ ctx, params, body }) => suspend(ctx, params.id!, body.reason));
platform.post("platform/workspaces/:id/reactivate", {}, ({ ctx, params }) => reactivate(ctx, params.id!));
platform.put("platform/workspaces/:id/plan", { body: z.object({ planId: z.preprocess((v) => v || null, z.string().max(100).nullable()) }) }, ({ ctx, params, body }) => setPlan(ctx, params.id!, body.planId));

platform.get("platform/people", { query: paging.extend({ q }) }, async ({ query }) => {
  const { rows, total } = await listPeople(query.q, query);
  return pageOf(rows, total, query);
});
platform.post("platform/people/:id/signout", {}, ({ ctx, params }) => signOutPerson(ctx, params.id!));

platform.put("platform/password", { body: z.object({ current: z.string().max(200), next: z.string().min(12, "Use at least 12 characters.").max(200) }) }, async ({ ctx, body }) => {
  if (!(await withinLimit(`admin-password:${ctx.userId}`, 10, 600))) throw new AppError(429, "rate_limited", "Too many attempts. Wait ten minutes and try again.");
  await changeAdminPassword(ctx.userId, (await currentSession())!.id, body.current, body.next, ctx.ip);
});

platform.get("platform/plans", {}, async () => ({ data: await listPlans() }));
platform.post("platform/plans", { body: plan }, ({ ctx, body }) => savePlan(ctx, null, body));
platform.put("platform/plans/:id", { body: plan }, ({ ctx, params, body }) => savePlan(ctx, params.id!, body));
platform.del("platform/plans/:id", {}, ({ ctx, params }) => deletePlan(ctx, params.id!));

platform.get("platform/log", { query: paging }, async ({ query }) => {
  const { rows, total } = await listLog({}, query);
  return pageOf(rows, total, query);
});

// The company's WhatsApp number for sign-in codes. What is stored is never sent back.
const access = z.object({ wabaId: z.string().trim().regex(/^\d{5,25}$/, "The account ID is a long number."), token: z.preprocess((v) => v || undefined, z.string().trim().min(20, "Paste the whole access token.").max(1000).optional()), appSecret: z.string().trim().max(100).optional() });
platform.get("platform/login-sender", {}, async () => ({ data: await getSenders() }));
platform.post("platform/login-sender/check", { body: access }, ({ body }) => checkSender(body));
platform.put("platform/login-sender", { body: access.extend({ phoneNumberId: z.string().regex(/^\d{5,25}$/), templateName: z.string().max(600), templateLanguage: z.string().max(20), supportContact: z.string().trim().max(60).regex(/^[^\n\t{}]*$/, "Use one line.").optional() }) }, ({ ctx, body }) => saveSender(ctx, body));
platform.post("platform/login-sender/test", { body: z.object({ phone: mobile }) }, ({ ctx, body }) => testSender(ctx, body.phone));
platform.post("platform/login-sender/test/verify", { body: typedCode }, ({ ctx, body }) => confirmTest(ctx, body.id, body.code));
platform.post("platform/login-sender/start", {}, ({ ctx }) => startSender(ctx));
platform.del("platform/login-sender/:which", {}, ({ ctx, params }) => removeSender(ctx, params.which!));

// The company's own apps and email address. Secrets are never sent back.
platform.get("platform/apps", {}, async () => ({ data: await getApps() }));
platform.put("platform/apps/google", { body: googleInput }, ({ ctx, body }) => saveGoogle(ctx, body));
platform.put("platform/apps/microsoft", { body: microsoftInput }, ({ ctx, body }) => saveMicrosoft(ctx, body));
platform.put("platform/apps/meta", { body: metaInput }, ({ ctx, body }) => saveMeta(ctx, body));
platform.put("platform/apps/mail", { body: mailInput }, ({ ctx, body }) => saveMail(ctx, body));
platform.post("platform/apps/mail/test", { body: z.object({ to: z.string().trim().pipe(z.email("Enter an email address.").max(254)) }) }, ({ ctx, body }) => testMail(ctx, body.to));
platform.post("platform/apps/cards/check", { body: cardsAccess }, ({ body }) => checkCards(body));
platform.put("platform/apps/cards", { body: cardsInput }, ({ ctx, body }) => saveCards(ctx, body));
platform.put("platform/apps/vision", { body: visionInput }, ({ ctx, body }) => saveVision(ctx, body));
platform.post("platform/cards/try", { rawBody: true }, async ({ req }) => {
  const { file } = await readUpload(req);
  if (!file) throw badRequest("Choose a photo of a card.");
  return tryCard(file.data);
});
platform.get("platform/webhook", {}, async () => ({ data: await webhookState() }));
platform.del("platform/apps/:key", {}, ({ ctx, params }) => removeApp(ctx, params.key!));
platform.post("platform/workspaces/:id/email", { rawBody: true }, async ({ ctx, params, req }) => {
  const { form, file } = await readUpload(req);
  return emailWorkspace(ctx, params.id!, billingInput.parse(Object.fromEntries([...form].filter(([, v]) => typeof v === "string"))), file);
});
