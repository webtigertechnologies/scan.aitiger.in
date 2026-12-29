/**
 * Billing contract for a future payment provider. PAYMENT_PROVIDER accepts only
 * "none" today, so there is no checkout anywhere in the app. Plans and usage
 * limits work without it. See docs/INTEGRATIONS.md before adding a provider.
 */
export interface BillingAdapter {
  createCheckout(i: { orgId: string; planId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Must verify the provider's signature against the raw body. */
  readWebhook(raw: Buffer, headers: Headers): Promise<{ orgId: string; planId: string; status: string; ref: string } | null>;
}
export const billing: BillingAdapter | null = null;
