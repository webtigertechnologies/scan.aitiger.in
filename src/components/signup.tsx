"use client";
import { useSyncExternalStore } from "react";
import { ActionForm } from "./client";
import { Field } from "./ui";

export function SignUpForm({ invite, token, referral }: { invite: { email: string; org: string } | null; token?: string; referral?: string }) {
  const zone = useSyncExternalStore(() => () => undefined, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "Asia/Kolkata");
  return (
    <ActionForm to="auth/signup" submit="Create account" next="/" extra={{ timezone: zone, inviteToken: token, referralCode: referral, ...(invite ? { email: invite.email } : {}) }}>
      <Field label="Your name"><input name="name" autoComplete="name" required /></Field>
      {invite ? <p>You are joining as <strong>{invite.email}</strong>.</p> : <Field label="Work email"><input name="email" type="email" autoComplete="email" required /></Field>}
      <Field label="Password" hint="At least 10 characters."><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
      {!invite && <Field label="Company or team name" hint="Optional. Leave it empty to work on your own."><input name="workspace" autoComplete="organization" /></Field>}
    </ActionForm>
  );
}
