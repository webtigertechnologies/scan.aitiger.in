import { z } from "zod";
import { deletePlan, getWorkspace, listLog, listPeople, listPlans, listWorkspaces, overview, reactivate, savePlan, sendReset, setPlan, signOutPerson, suspend } from "../../services/platform";
import { checkSender, confirmTest, getSender, removeSender, saveSender, setSenderOn, testSender } from "../../services/login-codes";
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
platform.post("platform/people/:id/reset", {}, ({ ctx, params }) => sendReset(ctx, params.id!));

platform.get("platform/plans", {}, async () => ({ data: await listPlans() }));
platform.post("platform/plans", { body: plan }, ({ ctx, body }) => savePlan(ctx, null, body));
platform.put("platform/plans/:id", { body: plan }, ({ ctx, params, body }) => savePlan(ctx, params.id!, body));
platform.del("platform/plans/:id", {}, ({ ctx, params }) => deletePlan(ctx, params.id!));

platform.get("platform/log", { query: paging }, async ({ query }) => {
  const { rows, total } = await listLog({}, query);
  return pageOf(rows, total, query);
});

// The company's WhatsApp number for sign-in codes. What is stored is never sent back.
const access = z.object({ wabaId: z.string().trim().regex(/^\d{5,25}$/, "The account ID is a long number."), token: z.string().trim().min(20, "Paste the whole access token.").max(1000), appSecret: z.string().trim().max(100).optional() });
platform.get("platform/login-sender", {}, async () => ({ data: await getSender() }));
platform.post("platform/login-sender/check", { body: access }, ({ body }) => checkSender(body));
platform.put("platform/login-sender", { body: access.extend({ phoneNumberId: z.string().regex(/^\d{5,25}$/), templateName: z.string().max(600), templateLanguage: z.string().max(20) }) }, ({ ctx, body }) => saveSender(ctx, body));
platform.post("platform/login-sender/test", { body: z.object({ phone: mobile }) }, ({ ctx, body }) => testSender(ctx, body.phone));
platform.post("platform/login-sender/test/verify", { body: typedCode }, ({ ctx, body }) => confirmTest(ctx, body.id, body.code));
platform.put("platform/login-sender/on", { body: z.object({ on: z.boolean() }) }, ({ ctx, body }) => setSenderOn(ctx, body.on));
platform.del("platform/login-sender", {}, ({ ctx }) => removeSender(ctx));
