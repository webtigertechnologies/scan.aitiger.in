import { type NextRequest, NextResponse } from "next/server";

/** Sets a fresh script nonce for every page. Meta's sign-up script is the only outside script, on one page. */
export function proxy(req: NextRequest) {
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
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  if (https) res.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  return res;
}
export const config = { matcher: ["/((?!api/|_next/static|_next/image|icon.svg).*)"] };
