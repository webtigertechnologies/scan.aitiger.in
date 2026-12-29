import { db } from "../db";
import { AppError } from "../errors";

export type Metric = "scans" | "messages";
const period = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));

export async function planFor(orgId: string) {
  const s = await db.subscription.findUnique({ where: { organisationId: orgId }, include: { plan: true } });
  return s?.plan ?? (await db.plan.findFirst({ where: { isDefault: true } }));
}

/** Counts one use, or refuses when the plan's monthly limit is reached. One atomic statement, so parallel jobs cannot overshoot. */
export async function meter(orgId: string, metric: Metric, qty = 1) {
  const plan = await planFor(orgId);
  const max = metric === "scans" ? plan?.maxScans : plan?.maxMessages;
  const p = period();
  await db.usageRecord.createMany({ data: [{ organisationId: orgId, metric, period: p }], skipDuplicates: true });
  const r = await db.usageRecord.updateMany({
    where: { organisationId: orgId, metric, period: p, ...(max != null ? { quantity: { lte: max - qty } } : {}) },
    data: { quantity: { increment: qty } },
  });
  if (!r.count) throw new AppError(402, "plan_limit", `Your plan's monthly limit of ${max} ${metric} is used up.`);
}

export async function usageSummary(orgId: string) {
  const [plan, rows, members] = await Promise.all([
    planFor(orgId),
    db.usageRecord.findMany({ where: { organisationId: orgId, period: period() } }),
    db.membership.count({ where: { organisationId: orgId, status: "ACTIVE" } }),
  ]);
  const used = (m: string) => rows.find((r) => r.metric === m)?.quantity ?? 0;
  return {
    plan: plan?.name ?? "Self-hosted, no limits",
    items: [
      { label: "Teammates", used: members, max: plan?.maxMembers ?? null },
      { label: "Card scans this month", used: used("scans"), max: plan?.maxScans ?? null },
      { label: "WhatsApp messages this month", used: used("messages"), max: plan?.maxMessages ?? null },
    ],
  };
}

export async function checkMemberLimit(orgId: string) {
  const plan = await planFor(orgId);
  if (plan?.maxMembers == null) return;
  if ((await db.membership.count({ where: { organisationId: orgId, status: "ACTIVE" } })) >= plan.maxMembers) {
    throw new AppError(402, "plan_limit", `Your plan allows ${plan.maxMembers} teammates.`);
  }
}
