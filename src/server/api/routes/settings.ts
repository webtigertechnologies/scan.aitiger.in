import { z } from "zod";
import { microsoftUrl } from "../../adapters/email/mailbox";
import { env } from "../../env";
import { AppError, badRequest } from "../../errors";
import { withinLimit } from "../../redis";
import { clientIp } from "../../auth/session";
import { readUpload } from "../../services/files";
import { autoInput, connectSmtp, disconnectMailbox, finishMicrosoft, gmailUrl, mailboxInput, microsoftState, optOut, saveAuto, sendTest } from "../../services/mailbox";
import { frameInput, prefsInput, saveFrame, saveFrameImage, savePrefs } from "../../services/prefs";
import { answerSupport, askSupport, setAi } from "../../services/support";
import { chooseWorkspace, linkCode, unlink } from "../../services/whatsapp/shared";
import { api, open, platform } from "../router";

// These belong to the person, not to the workspace's data, so every role may change its own.
const OWN = { role: "VIEWER" } as const;
api.patch("me/preferences", { ...OWN, body: prefsInput }, ({ ctx, body }) => savePrefs(ctx, body));
api.put("me/frame", { ...OWN, body: frameInput }, ({ ctx, body }) => saveFrame(ctx, body));
api.post("me/frame/image", { ...OWN, rawBody: true, limit: 20 }, async ({ ctx, req }) => {
  const { file } = await readUpload(req);
  if (!file) throw badRequest("Choose a picture.");
  return saveFrameImage(ctx, file);
});

// Where cards sent to the company's WhatsApp number are saved.
api.put("me/card-inbox", { ...OWN, body: z.object({ organisationId: z.string().max(60) }) }, ({ ctx, body }) => chooseWorkspace(ctx, body.organisationId));
api.post("me/card-inbox/link", { ...OWN, limit: 5 }, ({ ctx }) => linkCode(ctx));
api.del("me/card-inbox/link", OWN, ({ ctx }) => unlink(ctx));

// Checking a password at another company's server is slow and can be abused, so it is limited.
api.post("mailbox", { limit: 8, body: mailboxInput }, ({ ctx, body }) => connectSmtp(ctx, body));
api.del("mailbox", {}, ({ ctx }) => disconnectMailbox(ctx));
api.put("mailbox/auto", { body: autoInput }, ({ ctx, body }) => saveAuto(ctx, body));
api.post("mailbox/test", { limit: 5 }, ({ ctx }) => sendTest(ctx));
api.post("mailbox/google/connect", {}, async ({ ctx }) => ({ url: await gmailUrl(ctx) }));
api.post("mailbox/microsoft/connect", {}, async ({ ctx }) => ({ url: await microsoftUrl(microsoftState(ctx)) }));
api.get("mailbox/microsoft/callback", { role: "MEMBER" }, async ({ ctx, req }) => {
  const q = new URL(req.url).searchParams;
  const back = (k: string, v: string) => Response.redirect(`${env().APP_URL}/settings/email?${k}=${encodeURIComponent(v)}`, 303);
  if (q.get("error")) return back("error", q.get("error") === "access_denied" ? "Microsoft access was not allowed." : "Microsoft reported a problem. Your company may have to approve this app first.");
  try {
    await finishMicrosoft(ctx, q.get("code") ?? "", q.get("state") ?? "");
    return back("connected", "1");
  } catch (e) {
    return back("error", e instanceof AppError ? e.message : "Microsoft could not finish the sign-in. Try again.");
  }
});
open.post("public/unsubscribe/:token", {}, async ({ params }) => {
  const ip = await clientIp();
  if (ip !== "direct" && !(await withinLimit(`optout:ip:${ip}`, 30, 600))) throw new AppError(429, "rate_limited", "Too many requests. Try again later.");
  await optOut(params.token!);
});

api.patch("workspace/ai", { role: "ADMIN", body: z.object({ allowed: z.boolean() }) }, ({ ctx, body }) => setAi(ctx, body.allowed));

const message = z.object({ body: z.string().trim().min(1, "Write a message.").max(4000) });
api.post("support", { ...OWN, limit: 10, body: message }, ({ ctx, body }) => askSupport(ctx, body.body));
platform.post("platform/support/:org/:user", { body: message }, ({ ctx, params, body }) => answerSupport(ctx, params.org!, params.user!, body.body));
