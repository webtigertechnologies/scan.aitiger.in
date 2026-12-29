import { z } from "zod";
import { audit } from "../../audit";
import { db } from "../../db";
import { createOrg, invite, revokeInvite, updateMember } from "../../services/accounts";
import { api, pageOf, paging } from "../router";

const role = z.enum(["OWNER", "ADMIN", "MANAGER", "MEMBER", "VIEWER"]);

api.get("team", {}, async ({ ctx }) => {
  const rows = await db.membership.findMany({ where: { organisationId: ctx.orgId }, include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: "asc" } });
  return { data: rows.map((m) => ({ id: m.id, role: m.role, status: m.status, user: m.user })) };
});
api.post("team/invitations", { role: "ADMIN", body: z.object({ email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")), role }) }, ({ ctx, body }) => invite(ctx, body.email, body.role));
api.del("team/invitations/:id", { role: "ADMIN" }, ({ ctx, params }) => revokeInvite(ctx, params.id!));
api.patch("team/:id", { role: "ADMIN", body: z.object({ role: role.optional(), status: z.enum(["ACTIVE", "DEACTIVATED"]).optional() }) }, ({ ctx, params, body }) => updateMember(ctx, params.id!, body));

api.post("workspaces", { role: "VIEWER", limit: 5, body: z.object({ name: z.string().trim().min(1, "Enter a name.").max(100) }) }, async ({ ctx, body }) => {
  const org = await db.$transaction((tx) => createOrg(tx, ctx.userId, body.name, "TEAM", ctx.user.timezone));
  await db.session.update({ where: { id: ctx.sessionId }, data: { activeOrgId: org.id } });
  await audit({ orgId: org.id, userId: ctx.userId }, "workspace.created");
  return { id: org.id };
});

api.get("audit", { role: "ADMIN", query: paging }, async ({ ctx, query }) => {
  const where = { organisationId: ctx.orgId };
  const [rows, total] = await Promise.all([db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }), db.auditLog.count({ where })]);
  return pageOf(rows, total, query);
});
