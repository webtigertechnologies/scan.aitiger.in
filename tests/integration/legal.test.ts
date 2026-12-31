import { expect, it } from "vitest";

const base = "http://localhost:3100";
it.each([["/privacy", "Privacy policy"], ["/terms", "Terms of service"], ["/data-deletion", "Delete your data"]])("%s opens without signing in, also for Meta's crawler", async (path, title) => {
  for (const agent of ["Mozilla/5.0", "facebookexternalhit/1.1"]) {
    const r = await fetch(base + path, { redirect: "manual", headers: { "user-agent": agent } });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain(`<h1>${title}</h1>`);
    expect(html).not.toContain("to be added]");
    expect(html).not.toMatch(/name="robots" content="noindex/);
  }
});
it("links to them from the sign-in page", async () => {
  const html = await (await fetch(`${base}/signin`)).text();
  for (const p of ["/privacy", "/terms", "/data-deletion"]) expect(html).toContain(`href="${p}"`);
});
