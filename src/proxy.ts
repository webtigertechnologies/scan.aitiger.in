import { type NextRequest, NextResponse } from "next/server";
import { cleanHost, isLocalHost } from "@/lib/card";

/** The visitor's address when it is not the app's own: perhaps a domain someone connected to their card. */
function otherHost(req: NextRequest) {
  const h = cleanHost(req.headers.get("host") ?? "");
  if (!h || isLocalHost(h) || !process.env.APP_URL) return null;
  return h === new URL(process.env.APP_URL).hostname ? null : h;
}

/** The panel's files are under /admin. With a private ADMIN_PATH only that address opens them, and /admin is not found. */
function adminPage(path: string) {
  const name = process.env.ADMIN_PATH || "admin";
  if (name === "admin") return null;
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  return under(`/${name}`) ? `/admin${path.slice(name.length + 1)}` : under("/admin") ? "/_none" : null;
}

/** Sets a fresh script nonce for every page. Meta's sign-up script is the only outside script, on one page. */
export function proxy(req: NextRequest) {
  const own = otherHost(req);
  // Such a domain shows one card and nothing of the app.
  if (own && req.nextUrl.pathname !== "/") return NextResponse.redirect(`${process.env.APP_URL?.startsWith("https:") ? "https" : "http"}://${req.headers.get("host")}/`);
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV !== "production";
  const meta = req.nextUrl.pathname.startsWith("/integrations/whatsapp");
  const https = (process.env.APP_URL ?? "").startsWith("https://");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ""}${meta ? " https://connect.facebook.net" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "media-src 'self'",
    `connect-src 'self'${dev ? " ws:" : ""}${meta ? " https://graph.facebook.com https://www.facebook.com https://connect.facebook.net" : ""}`,
    `frame-src ${meta ? "https://www.facebook.com https://web.facebook.com" : "'none'"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const to = req.nextUrl.clone();
  const page = own ? `/d/${own}` : adminPage(to.pathname);
  if (page) to.pathname = page;
  const res = page ? NextResponse.rewrite(to, { request: { headers } }) : NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  if (https) res.headers.set("strict-transport-security", own ? "max-age=31536000" : "max-age=31536000; includeSubDomains"); // a customer's other subdomains are not ours to decide about
  return res;
}
export const config = { matcher: ["/((?!api/|_next/static|_next/image|icon.svg).*)"] };
