import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

const goes = (path: string, host = "app.example") => {
  const to = proxy(new NextRequest(`https://${host}${path}`, { headers: { host } })).headers.get("x-middleware-rewrite");
  return to && new URL(to).pathname + new URL(to).search;
};
beforeEach(() => void vi.stubEnv("APP_URL", "https://app.example"));
afterEach(() => void vi.unstubAllEnvs());

describe("the address of the super admin panel", () => {
  it("opens the panel at the private name only", () => {
    vi.stubEnv("ADMIN_PATH", "secret-door");
    expect(goes("/secret-door")).toBe("/admin");
    expect(goes("/secret-door/people?q=a")).toBe("/admin/people?q=a");
    for (const p of ["/admin", "/admin/login", "/admin/settings/whatsapp"]) expect(goes(p), p).toBe("/_none");
    for (const p of ["/", "/secret-doors", "/administrators", "/signin"]) expect(goes(p), p).toBeNull();
  });
  it("is /admin when no name is set", () => {
    for (const v of ["", "admin"]) { vi.stubEnv("ADMIN_PATH", v); expect(goes("/admin/people")).toBeNull(); }
  });
  it("is not on a customer's own card domain", () => {
    vi.stubEnv("ADMIN_PATH", "secret-door");
    expect(goes("/", "card.customer.example")).toBe("/d/card.customer.example");
    expect(goes("/secret-door", "card.customer.example")).toBeNull(); // sent to the card
  });
});
