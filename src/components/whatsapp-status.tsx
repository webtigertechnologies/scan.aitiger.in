import type { ReactNode } from "react";
import { DisconnectWhatsApp } from "@/components/admin";
import { ActionButton, ActionForm, Copy, Modal } from "@/components/client";
import { NotOpen } from "@/components/settings";
import { Badge, Card, Field } from "@/components/ui";
import { KeepFresh } from "@/components/whatsapp-connect";
import { canSend, dailyLimit, healthRows, plain } from "@/lib/whatsapp-status";
import type { PhoneDetails, WabaDetails } from "@/server/adapters/meta/graph";
import { metaApp, webhookSecrets } from "@/server/apps";
import { db } from "@/server/db";
import type { PageCtx } from "@/server/page";
import { redis } from "@/server/redis";
import { ownApp, ownWebhook } from "@/server/services/whatsapp/connection";

const Id = ({ v }: { v: string }) => <span className="row" style={{ gap: 8 }}><span className="mono">{v}</span><Copy text={v} /></span>;
/** A line only when Meta reported something. */
const Fact = ({ name, children }: { name: string; children: ReactNode }) => (children === null || children === undefined || children === "" ? null : <><dt>{name}</dt><dd>{children}</dd></>);
const state = (v: string | undefined) => (v ? <Badge s={v} label={plain(v)} /> : null);

/** What to paste into the customer's own Meta app, and whether Meta has used it. */
export async function OwnWebhook({ orgId, when, last }: { orgId: string; when: (d: Date) => string; last?: Date | null }) {
  const hook = ownWebhook(orgId);
  const at = Number(await redis().get(`webhook:confirmed:${orgId}`).catch(() => null));
  return (
    <>
      <p>In <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">your Meta app</a>, open WhatsApp, Configuration. Enter these two and press Verify and save. Without this step you can send, but replies do not arrive here.</p>
      {["localhost", "127.0.0.1"].includes(new URL(hook.address).hostname) && <p className="note warn">This is a copy on a computer, and Meta cannot reach it. Use the address from the live site.</p>}
      <dl className="facts wide"><dt>Callback URL</dt><dd><Id v={hook.address} /></dd><dt>Verify token</dt><dd><Id v={hook.token} /></dd><dt>Meta&apos;s check</dt><dd>{at || last ? <Badge s="ACTIVE" label={at ? `Confirmed ${when(new Date(at))}` : "Confirmed"} /> : <Badge s="PENDING" label="Not confirmed yet" />}</dd></dl>
      <p className="small soft">Then subscribe to <code>messages</code>, <code>message_template_status_update</code>, <code>message_template_quality_update</code>, <code>template_category_update</code>, <code>phone_number_quality_update</code> and <code>account_update</code>. If your number also runs in the WhatsApp Business app, add <code>smb_message_echoes</code>.</p>
    </>
  );
}

function Choices({ admin, ready, platform }: { admin: boolean; ready: boolean; platform: boolean }) {
  if (!admin) return <Card title="WhatsApp Business" action={<Badge s="OFF" label="Not connected" />}><p className="soft">Ask an administrator of your workspace to connect it.</p></Card>;
  return (
    <><p className="row"><Badge s="OFF" label="Not connected" /> Choose how to connect your number.</p>
    <div className="half two">
      <Card title="Login with Facebook">
        <p>Sign in at Meta, choose your business and your number, and you are done. There is nothing to copy.</p>
        <p className="small soft">Works with a new number, and with one you already use in the WhatsApp Business app.</p>
        {ready ? <div><a className="btn primary" href="/integrations/whatsapp">Login with Facebook</a></div> : <NotOpen what="Login with Facebook" tab="whatsapp" admin={platform} />}
      </Card>
      <Card title="Manual setup">
        <p>Use your own Meta app. You copy its IDs and access token here, and one address from here to Meta.</p>
        <p className="small soft">For businesses that already have a WhatsApp Business Account on Meta&apos;s developer site.</p>
        <div><a className={`btn ${ready ? "" : "primary"}`} href="/integrations/whatsapp?way=manual">Set up manually</a></div>
      </Card>
    </div></>
  );
}

export async function WhatsApp({ c }: { c: PageCtx }) {
  const [app, secrets, conns, last] = await Promise.all([
    metaApp(),
    webhookSecrets(),
    db.whatsAppConnection.findMany({ where: { organisationId: c.orgId, status: { not: "DISCONNECTED" } }, include: { assets: { orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] } }, orderBy: { createdAt: "asc" } }),
    db.whatsAppOnboarding.findFirst({ where: { organisationId: c.orgId }, orderBy: { createdAt: "desc" } }),
  ]);
  const admin = c.can("ADMIN");
  const attempt = last?.detail as { error?: string; step?: string } | null;
  if (!conns.length) {
    return (
      <>
        <Choices admin={admin} ready={Boolean(app)} platform={c.user.isPlatformAdmin} />
        {admin && last && ["CANCELLED", "ERROR"].includes(last.status) && <p className="small soft">Last attempt with Facebook, {c.when(last.createdAt)}: {last.status === "CANCELLED" ? "closed before it was finished" : "failed"}{attempt?.error ? `. ${attempt.error}` : attempt?.step ? ` at ${plain(attempt.step).toLowerCase()}` : ""}.</p>}
      </>
    );
  }
  return (
    <>
      {conns.map((x) => {
        const w = (x.details ?? {}) as WabaDetails;
        const main = x.assets[0];
        const say = canSend(x, main);
        const own = ownApp(x);
        const manage = (page: string) => `https://business.facebook.com/wa/manage/${page}/?waba_id=${x.wabaId}`;
        const links: [string, string][] = [[manage("home"), "WhatsApp Manager"], [manage("phone-numbers"), "Phone numbers and quality"], [manage("message-templates"), "Message templates"], ["https://business.facebook.com/settings/security", "Business verification"]];
        return (
          <div key={x.id} className="stack-l">
            <Card title={x.name ?? "WhatsApp Business Account"} action={<Badge s={x.status} />}>
              <div className={`note ${say.tone}`} role="status"><strong>{say.title}</strong><br />{say.detail}</div>
              {healthRows((main?.details as PhoneDetails | null)?.health_status).length > 0 && (
                <ul className="plain health" aria-label="Health reported by Meta">
                  {healthRows((main?.details as PhoneDetails | null)?.health_status).map((h) => (
                    <li key={`${h.name}${h.id}`}><span className="grow"><span className="strong">{h.name}</span>{h.id && <span className="small soft mono">{h.id}</span>}</span><Badge s={h.state} label={plain(h.state)} />{h.notes.map((n) => <p key={n} className="small">{n}</p>)}</li>
                  ))}
                </ul>
              )}
              <div className="row between">
                <span className="small soft">Checked with Meta: {x.lastCheckedAt ? c.when(x.lastCheckedAt) : "not yet"}</span>
                {c.can("MANAGER") && <ActionButton className="btn" to={`whatsapp/connections/${x.id}/check`} done="Updated.">Refresh from Meta</ActionButton>}
              </div>
              {c.can("MANAGER") && <KeepFresh id={x.id} last={x.lastCheckedAt?.getTime() ?? 0} />}
              {admin && ["PENDING", "ACTION_NEEDED"].includes(x.status) && <ActionForm to={`whatsapp/connections/${x.id}/activate`} submit="Try the remaining steps again" className="row end"><Field label="Two-step PIN" hint="Only if the number already has one."><input name="pin" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="off" /></Field></ActionForm>}
            </Card>

            {x.assets.map((a) => {
              const d = (a.details ?? {}) as PhoneDetails;
              const other = a.id !== main?.id && d.health_status?.can_send_message;
              return (
                <Card key={a.id} title={<span className="num">{a.displayPhoneNumber ?? "Phone number"}</span>} action={a.isDefault ? <Badge s="ACTIVE" label="Used for sending" /> : admin ? <ActionButton to={`whatsapp/numbers/${a.id}/default`}>Use for sending</ActionButton> : undefined}>
                  <dl className="facts wide">
                    <Fact name="Status">{state(d.status)}</Fact>
                    {other && <Fact name="Sending">{state(other)}</Fact>}
                    <Fact name="Verified name">{a.verifiedName}</Fact>
                    <Fact name="Name review">{d.name_status && d.name_status !== "NONE" ? plain(d.name_status) : null}</Fact>
                    <Fact name="Phone number ID"><Id v={a.phoneNumberId} /></Fact>
                    <Fact name="Quality">{a.qualityRating ? <Badge s={a.qualityRating} label={plain(a.qualityRating)} /> : "Not rated yet"}</Fact>
                    <Fact name="Daily limit">{dailyLimit(a.messagingLimit) ?? "Not reported"}</Fact>
                    <Fact name="Sending speed">{d.throughput?.level && plain(d.throughput.level)}</Fact>
                    <Fact name="Ownership">{d.code_verification_status && plain(d.code_verification_status)}</Fact>
                    <Fact name="Platform">{d.platform_type && plain(d.platform_type)}</Fact>
                    <Fact name="WhatsApp Business app">{d.is_on_biz_app === undefined ? null : d.is_on_biz_app ? "Also in use on your phone. Change your business profile there." : "Not in use with this number"}</Fact>
                    <Fact name="Official account">{d.is_official_business_account === undefined ? null : d.is_official_business_account ? "Yes, with the badge" : "No"}</Fact>
                  </dl>
                </Card>
              );
            })}

            <Card title="Account">
              <dl className="facts wide">
                <Fact name="WhatsApp Business Account ID"><Id v={x.wabaId} /></Fact>
                <Fact name="Business ID">{x.businessId && <Id v={x.businessId} />}</Fact>
                <Fact name="App ID">{own ? <Id v={own.id} /> : app ? <Id v={app.appId} /> : null}</Fact>
                <Fact name="Account status">{state(w.status)}</Fact>
                <Fact name="Account review">{state(w.account_review_status)}</Fact>
                <Fact name="Business verification">{w.business_verification_status && <Badge s={w.business_verification_status.toUpperCase()} label={plain(w.business_verification_status)} />}</Fact>
                <Fact name="Marketing messages">{w.marketing_messages_onboarding_status && plain(w.marketing_messages_onboarding_status)}</Fact>
                <Fact name="Template analytics">{w.is_enabled_for_insights === undefined ? null : w.is_enabled_for_insights ? "On" : "Off"}</Fact>
                <Fact name="Country">{w.country}</Fact>
                <Fact name="Currency">{w.currency}</Fact>
                <Fact name="Connected with">{own ? "Manual setup" : "Login with Facebook"}</Fact>
                <Fact name="Access">{x.tokenExpiresAt ? <span style={{ color: "var(--bad)" }}>Ends {c.when(x.tokenExpiresAt)}. {own ? "Use a permanent token instead." : "Connect again before then."}</span> : "Does not expire"}</Fact>
                <Fact name="Permissions">{x.scopes.map((s) => <code key={s} style={{ display: "block" }}>{s}</code>)}</Fact>
                <Fact name="Events from Meta">{x.webhookSubscribedAt ? "Subscribed" : "Not subscribed"}. {x.lastWebhookAt ? `Last one ${c.when(x.lastWebhookAt)}.` : "None received yet."}</Fact>
              </dl>
              <p className="small soft">At Meta: {links.map(([href, label], i) => <span key={href}>{i > 0 && ", "}<a href={href} target="_blank" rel="noreferrer">{label}</a></span>)}. Meta bills you directly, so add a payment method in WhatsApp Manager.</p>
              {admin && <div className="row">{own && <a className="btn" href="/integrations/whatsapp?way=manual">Change number or token</a>}<Modal className="btn danger" label="Disconnect" title="Disconnect WhatsApp"><DisconnectWhatsApp id={x.id} manual={Boolean(own)} /></Modal></div>}
            </Card>

            {admin && own && !secrets.includes(own.secret) && <Card title="Receiving messages"><OwnWebhook orgId={c.orgId} when={c.when} last={x.lastWebhookAt} /></Card>}
          </div>
        );
      })}
      {admin && <p className="small"><a href="/integrations/whatsapp">Connect another account</a></p>}
    </>
  );
}
