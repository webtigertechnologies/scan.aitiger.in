import { createHmac } from "node:crypto";
import dns from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { decrypt } from "../crypto";
import { db } from "../db";
import { badRequest, PermanentError } from "../errors";

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(net, bits, "ipv4");

/** Only global addresses may be called. For IPv6 that means 2000::/3, minus ranges that embed other addresses. */
export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, "ipv4");
  if (v !== 6) return false;
  const first = parseInt(ip.split(":")[0] || "0", 16);
  const second = parseInt(ip.split(":")[1] || "0", 16);
  if (first < 0x2000 || first > 0x3fff) return false;
  return !(first === 0x2002 || (first === 0x2001 && (second < 0x200 || second === 0xdb8)));
}

export function checkUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw badRequest("Enter a full web address.");
  }
  if (u.protocol !== "https:") throw badRequest("The address must start with https://.");
  if (u.username || u.password) throw badRequest("Do not put a username or password in the address.");
  if (u.port && u.port !== "443") throw badRequest("Only the standard HTTPS port is allowed.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(local|internal|localhost)$/i.test(host)) throw badRequest("That address is not reachable from the internet.");
  return u;
}

/** Checks the address that is actually connected to, which also stops DNS rebinding. */
export const publicLookup: LookupFunction = (host, opts, cb) => {
  dns.lookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return cb(err, "", 0);
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) return cb(Object.assign(new Error("The address points to a private network."), { code: "EBLOCKED" }), "", 0);
    if ((opts as { all?: boolean }).all) return (cb as unknown as (e: null, l: dns.LookupAddress[]) => void)(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
};

function post(u: URL, body: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(u, { method: "POST", lookup: publicLookup, headers: { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(body) }, timeout: 10_000 }, (res) => {
      // The body is not needed and redirects are not followed.
      res.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(new Error("The endpoint did not answer in 10 seconds.")));
    req.on("error", reject);
    req.end(body);
  });
}

export const signWebhook = (secret: string, timestamp: string, body: string) => `v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;

export async function deliverWebhook(id: string, lastAttempt: boolean) {
  const claimed = await db.webhookDelivery.updateMany({ where: { id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "SENDING", attempts: { increment: 1 } } });
  if (!claimed.count) return;
  const d = await db.webhookDelivery.findUniqueOrThrow({ where: { id }, include: { endpoint: true } });
  const body = JSON.stringify({ id: d.id, ...(d.payload as object) });
  const ts = String(Math.floor(Date.now() / 1000));
  let status = 0;
  let error: string | null = null;
  try {
    if (!d.endpoint.enabled) throw new PermanentError("The endpoint is turned off.");
    const secret = decrypt(d.endpoint.secretEnc, `webhook:${d.organisationId}`);
    status = await post(checkUrl(d.endpoint.url), body, { "x-cardloop-delivery": d.id, "x-cardloop-timestamp": ts, "x-cardloop-signature": signWebhook(secret, ts, body), "user-agent": "AITIGER-Webhooks/1" });
    if (status < 200 || status >= 300) error = `The endpoint answered ${status}.`;
  } catch (e) {
    error = (e as Error).message;
  }
  const final = !error || lastAttempt;
  await db.webhookDelivery.update({ where: { id }, data: { status: !error ? "DELIVERED" : final ? "FAILED" : "PENDING", responseStatus: status || null, error } });
  if (error) throw new Error(error);
}
