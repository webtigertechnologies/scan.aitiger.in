/** Emails an administrator sends to a customer from the company's address. The texts are a start, and can be changed before sending. */
export const BILLING_MAILS = {
  invoice: { name: "Invoice", subject: "Your {{app}} invoice", body: "Hello {{name}},\n\nPlease find the invoice for {{workspace}} attached.\n\nThank you,\n{{sender}}" },
  payment_received: { name: "Payment received", subject: "We received your payment", body: "Hello {{name}},\n\nThank you. We received your payment for {{workspace}}.\n\nRegards,\n{{sender}}" },
  payment_due: { name: "Payment reminder", subject: "Payment for {{app}} is due", body: "Hello {{name}},\n\nThis is a reminder that a payment for {{workspace}} is due. If you have already paid, please ignore this email.\n\nRegards,\n{{sender}}" },
  notice: { name: "Something else", subject: "", body: "Hello {{name}},\n\n\n\nRegards,\n{{sender}}" },
} as const;
export type BillingMail = keyof typeof BILLING_MAILS;
