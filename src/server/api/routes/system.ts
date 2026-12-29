import { db } from "../../db";
import { redis } from "../../redis";
import { open } from "../router";

const check = (p: Promise<unknown>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(r, 2000, false))]).catch(() => false);

/** Liveness: the process answers. */
open.get("health", {}, async () => ({ status: "ok" }));
/** Readiness: everything a request needs is reachable. Names only, never details. */
open.get("health/ready", {}, async () => {
  const [database, queue] = await Promise.all([check(db.$queryRaw`SELECT 1`), check(redis().ping())]);
  const ok = database && queue;
  return Response.json({ status: ok ? "ok" : "unavailable", checks: { app: true, database, queue } }, { status: ok ? 200 : 503 });
});
