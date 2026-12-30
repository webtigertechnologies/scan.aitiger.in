"use client";
import { useState } from "react";
import { BILLING_MAILS, type BillingMail } from "@/lib/billing-mail";
import { MAIL_PROVIDERS, type MailProvider } from "@/lib/mail";
import { ActionForm } from "./client";
import { Field } from "./ui";

const KEPT = "Leave empty to keep the saved one.";
const Secret = ({ name, label, saved, hint }: { name: string; label: string; saved: boolean; hint: string }) => <Field label={label} hint={saved ? KEPT : hint}><input name={name} type="password" autoComplete="off" required={!saved} placeholder={saved ? "Saved" : undefined} /></Field>;

export function OauthAppForm({ app, clientId }: { app: "google" | "microsoft"; clientId?: string }) {
  const [id, setId] = useState(clientId ?? "");
  const g = app === "google";
  return (
    <ActionForm to={`platform/apps/${app}`} method="PUT" submit="Save" busy={`Checking with ${g ? "Google" : "Microsoft"}…`} done="Saved. Customers can connect now.">
      <Field label={g ? "Client ID" : "Application (client) ID"} hint={g ? "Ends in .apps.googleusercontent.com" : undefined}><input name="clientId" value={id} onChange={(e) => setId(e.target.value)} required autoComplete="off" /></Field>
      <Secret name="clientSecret" label={g ? "Client secret" : "Client secret (the Value, not the ID)"} saved={Boolean(clientId) && id.trim() === clientId} hint="Stored encrypted and never shown again." />
    </ActionForm>
  );
}

export function MetaAppForm({ appId, configId, version }: { appId?: string; configId?: string; version?: string }) {
  const [id, setId] = useState(appId ?? "");
  return (
    <ActionForm to="platform/apps/meta" method="PUT" submit="Save" busy="Checking with Meta…" done="Saved. Meta accepted the app ID and secret.">
      <div className="fields">
        <Field label="Meta app ID"><input name="appId" value={id} onChange={(e) => setId(e.target.value)} inputMode="numeric" required autoComplete="off" /></Field>
        <Secret name="appSecret" label="Meta app secret" saved={Boolean(appId) && id.trim() === appId} hint="Stored encrypted and never shown again." />
        <Field label="Embedded Signup configuration ID"><input name="configId" defaultValue={configId} inputMode="numeric" required autoComplete="off" /></Field>
        <Field label="Embedded Signup version" hint="The one chosen in that configuration."><select name="signupVersion" defaultValue={version ?? "v4"}><option value="v4">v4</option><option value="v5">v5</option></select></Field>
      </div>
    </ActionForm>
  );
}

type Box = { provider: MailProvider; host: string; port: number; username: string; fromName: string; fromAddress: string };
export function MailAppForm({ box, name }: { box: Box | null; name: string }) {
  const [p, setP] = useState<MailProvider>(box?.provider ?? "hostinger");
  const [address, setAddress] = useState(box?.fromAddress ?? "");
  const m = MAIL_PROVIDERS[p];
  const [host, setHost] = useState(box?.host ?? "");
  const [user, setUser] = useState(box && box.username !== box.fromAddress ? box.username : "");
  const same = Boolean(box) && box!.provider === p && box!.fromAddress === address.trim().toLowerCase() && (p !== "other" || (box!.host === host.trim().toLowerCase() && box!.username === (user.trim() || box!.fromAddress)));
  return (
    <ActionForm to="platform/apps/mail" method="PUT" submit="Save" busy="Signing in to the mail server…" done="Saved. The mail server accepted the sign-in.">
      <Field label="Where is this mailbox?"><select name="provider" value={p} onChange={(e) => setP(e.target.value as MailProvider)}>{Object.entries(MAIL_PROVIDERS).map(([k, v]) => <option key={k} value={k}>{k === "other" ? "Another mail server (enter SMTP details)" : v.name}</option>)}</select></Field>
      <p className="small soft">{m.help} {m.link && <a href={m.link} target="_blank" rel="noreferrer">Open that page</a>}</p>
      <div className="fields">
        <Field label="Email address"><input name="fromAddress" type="email" value={address} onChange={(e) => setAddress(e.target.value)} required autoComplete="off" placeholder="billing@example.com" /></Field>
        <Field label="Name people see"><input name="fromName" defaultValue={box?.fromName ?? name} required maxLength={100} /></Field>
        <Secret key={p} name="password" label={m.password} saved={same} hint="Stored encrypted and never shown again." />
        {p === "other" && <>
          <Field label="SMTP server"><input name="host" value={host} onChange={(e) => setHost(e.target.value)} required placeholder="smtp.example.com" /></Field>
          <Field label="Port"><select name="port" defaultValue={String(box?.port ?? 465)}><option value="465">465 (SSL)</option><option value="587">587 (STARTTLS)</option></select></Field>
          <Field label="User name" hint="Leave empty if it is the email address."><input name="username" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" /></Field>
        </>}
      </div>
    </ActionForm>
  );
}

export function BillingMailForm({ org, to, vars }: { org: string; to: string; vars: Record<string, string> }) {
  const fill = (t: string) => t.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
  const [k, setK] = useState<BillingMail>("invoice");
  return (
    <ActionForm files to={`platform/workspaces/${org}/email`} submit="Send email" busy="Sending…" done="Queued. Its state is shown in the list on this page.">
      <Field label="What is it?"><select name="kind" value={k} onChange={(e) => setK(e.target.value as BillingMail)}>{Object.entries(BILLING_MAILS).map(([v, m]) => <option key={v} value={v}>{m.name}</option>)}</select></Field>
      <Field label="To"><input name="to" type="email" defaultValue={to} required /></Field>
      <Field label="Subject"><input key={k} name="subject" defaultValue={fill(BILLING_MAILS[k].subject)} required maxLength={200} /></Field>
      <Field label="Message"><textarea key={k} name="body" rows={9} defaultValue={fill(BILLING_MAILS[k].body)} required maxLength={10_000} /></Field>
      <Field label="File (optional)" hint="A PDF of the invoice or receipt, up to 20 MB."><input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" /></Field>
    </ActionForm>
  );
}
