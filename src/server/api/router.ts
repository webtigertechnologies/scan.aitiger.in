import type { ZodType, infer as Infer } from "zod";
import { z, ZodError } from "zod";
import type { Role } from "@/generated/prisma/enums";
import { AppError, badRequest, forbidden } from "../errors";
import { hasRole } from "../auth/roles";
import { type Admin, type Ctx, clientIp, currentAdmin, currentCtx, currentSession, myWorkspaces } from "../auth/session";
import { env } from "../env";
import { log } from "../logger";
import { randomToken } from "../crypto";
import { withinLimit } from "../redis";

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type Access = "member" | "public" | "platform";
type Args<B, Q, C = Ctx> = { ctx: C; params: Record<string, string>; body: B; query: Q; req: Request };

type Options<B extends ZodType, Q extends ZodType> = {
  /** Lowest role allowed. Defaults: VIEWER for reads, MEMBER for writes. */
  role?: Role;
  body?: B;
  query?: Q;
  /** Requests per minute, per user. */
  limit?: number;
  /** Skip the JSON body: the handler reads the request itself. */
  rawBody?: boolean;
  /** Turned off unless the workspace has this module enabled. */
  feature?: string;
  /** Called by another server, such as Meta, so there is no Origin header to check. */
  external?: boolean;
};

type Entry = {
  method: Method;
  parts: string[];
  access: Access;
  opts: Options<ZodType, ZodType>;
  handler: (a: Args<never, never>) => Promise<unknown>;
};

const table: Entry[] = [];

function add<C = Ctx>(method: Method, access: Access) {
  return <B extends ZodType = z.ZodUnknown, Q extends ZodType = z.ZodUnknown>(
    path: string,
    opts: Options<B, Q>,
    handler: (a: Args<Infer<B>, Infer<Q>, C>) => Promise<unknown>,
  ) => {
    table.push({ method, parts: path.split("/").filter(Boolean), access, opts, handler: handler as unknown as Entry["handler"] });
  };
}

/** Signed-in, workspace-scoped routes. Access checks run here, before any handler. */
export const api = { get: add("GET", "member"), post: add("POST", "member"), patch: add("PATCH", "member"), put: add("PUT", "member"), del: add("DELETE", "member") };
/** Routes that work without a session. Each one authenticates in its own way. */
export const open = { get: add("GET", "public"), post: add("POST", "public") };
/** Routes across workspaces, for server administrators only. To anyone else they do not exist. */
export const platform = { get: add<Admin>("GET", "platform"), post: add<Admin>("POST", "platform"), patch: add<Admin>("PATCH", "platform"), put: add<Admin>("PUT", "platform"), del: add<Admin>("DELETE", "platform") };

function match(method: string, path: string[]) {
  let methodMismatch = false;
  for (const e of table) {
    if (e.parts.length !== path.length) continue;
    const params: Record<string, string> = {};
    if (!e.parts.every((p, i) => (p.startsWith(":") ? ((params[p.slice(1)] = path[i]!), true) : p === path[i]))) continue;
    if (e.method === method) return { entry: e, params };
    methodMismatch = true;
  }
  return { methodMismatch };
}

const errorBody = (code: string, message: string, requestId: string, details?: unknown) => ({ error: { code, message, details, requestId } });

export async function handle(req: Request, path: string[]): Promise<Response> {
  const requestId = randomToken(9);
  const started = Date.now();
  let status = 200;
  try {
    const out = await dispatch(req, path);
    const res = new Response(out.body, out); // a redirect's own headers cannot be changed
    status = res.status;
    res.headers.set("x-request-id", requestId);
    if (!res.headers.has("cache-control")) res.headers.set("cache-control", "no-store");
    return res;
  } catch (e) {
    if (e instanceof AppError) {
      status = e.status;
      return Response.json(errorBody(e.code, e.message, requestId, e.details), { status });
    }
    if (e instanceof ZodError) {
      status = 422;
      const details = e.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
      const first = details[0];
      return Response.json(errorBody("validation_failed", first ? `${first.field ? `${first.field}: ` : ""}${first.message}` : "Check the values and try again.", requestId, details), { status });
    }
    if ((e as { code?: string }).code === "P2002") {
      status = 409;
      return Response.json(errorBody("conflict", "That already exists.", requestId), { status });
    }
    status = 500;
    log.error({ err: e as Error, requestId, path: path.join("/") }, "request failed");
    return Response.json(errorBody("internal", `Something went wrong on our side. Reference: ${requestId}`, requestId), { status });
  } finally {
    log.info({ requestId, method: req.method, path: `/api/v1/${path.join("/")}`, status, ms: Date.now() - started }, "request");
  }
}

async function dispatch(req: Request, path: string[]): Promise<Response> {
  const m = match(req.method, path);
  if (!m.entry) throw m.methodMismatch ? new AppError(405, "method_not_allowed", "Method not allowed.") : new AppError(404, "not_found", "No such endpoint.");
  const { entry, params } = m;
  const { opts } = entry;
  const write = entry.method !== "GET";

  // SameSite=Lax already blocks most cross-site writes; the Origin check covers the rest.
  if (write && !opts.external && req.headers.get("origin") !== new URL(env().APP_URL).origin) throw forbidden("This request came from another site.");
  let ctx: Ctx | Admin | null = null;
  if (entry.access === "platform") {
    if (!(await currentSession())) throw new AppError(401, "unauthenticated", "Sign in to continue.");
    const admin = await currentAdmin();
    if (!admin) throw new AppError(404, "not_found", "No such endpoint.");
    ctx = { userId: admin.id, ip: await clientIp() };
    if (!(await withinLimit(`platform:${admin.id}`, 240, 60))) throw new AppError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  }
  if (entry.access === "member") {
    const c = await currentCtx();
    if (!c && (await myWorkspaces()).some((o) => o.suspendedAt)) throw new AppError(403, "workspace_suspended", "This workspace is suspended. Reload the page for details.");
    if (!c) throw new AppError(401, "unauthenticated", "Sign in to continue.");
    if (!hasRole(c.role, opts.role ?? (write ? "MEMBER" : "VIEWER"))) throw forbidden();
    if (opts.feature && !c.org.features[opts.feature]) throw forbidden("This module is turned off for your workspace.");
    ctx = { ...c, ip: await clientIp() };
    if (write || opts.limit) {
      const ok = await withinLimit(`u:${c.userId}:${opts.limit ? path.join("/") : "write"}`, opts.limit ?? 240, 60);
      if (!ok) throw new AppError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
    }
  }

  const query = opts.query ? opts.query.parse(Object.fromEntries(new URL(req.url).searchParams)) : undefined;
  let body: unknown;
  if (opts.body) {
    const text = await req.text();
    if (text.length > 4_000_000) throw new AppError(413, "too_large", "That request is too large.");
    try {
      body = opts.body.parse(text ? JSON.parse(text) : {});
    } catch (e) {
      if (e instanceof SyntaxError) throw badRequest("The request body is not valid JSON.");
      throw e;
    }
  }
  const out = await entry.handler({ ctx: ctx as never, params, query: query as never, body: body as never, req });
  if (out instanceof Response) return out;
  return Response.json(out ?? { ok: true });
}

export const paging = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });
export const pageOf = <T>(items: T[], total: number, p: { page: number; pageSize: number }) => ({
  data: items,
  pagination: { page: p.page, pageSize: p.pageSize, total, pages: Math.max(1, Math.ceil(total / p.pageSize)) },
});
