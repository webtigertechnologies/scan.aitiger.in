import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { mobileOf } from "@/lib/normalize";
import { connect, type Person, signUp } from "../support/client";

type M = { kind: string; value: string; normalized: string; isPrimary: boolean };
const numbers = async (p: Person, id: string) => ((await p.ok("GET", `contacts/${id}`)).methods as M[]).filter((m) => m.kind === "PHONE").map((m) => [m.value, m.isPrimary]).sort((a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0])));
const add = async (p: Person, body: object) => (await p.ok("POST", "contacts", { name: "Asha Rao", allowDuplicate: true, ...body })).id as string;

describe("a contact's mobile number", () => {
  it("is one Indian number without spaces, and other numbers are phone numbers", async () => {
    const p = await signUp("Mobile Co");
    const id = await add(p, { mobile: "98200 11111", phones: "022 2345 6789\n98200 22222\n+91 9820011111" });
    expect(await numbers(p, id)).toEqual([["+919820011111", true], ["022 2345 6789", false], ["98200 22222", false]]);
    for (const mobile of ["022 2345 6789", "98200 1111", "+44 20 7946 0101"]) {
      const r = await p.call("PATCH", `contacts/${id}`, { mobile });
      expect([r.status, r.body.error.message.includes("not an Indian mobile number")], mobile).toEqual([400, true]);
    }
    await p.ok("PATCH", `contacts/${id}`, { mobile: "+91 98200-33333" });
    await p.ok("PATCH", `contacts/${id}`, { emails: "asha@example.com" });
    expect((await numbers(p, id))[0]).toEqual(["+919820033333", true]);
    expect(await numbers(p, await add(p, { phones: "080 2222 1111, 98200 44444" }))).toEqual([["+919820044444", true], ["080 2222 1111", false]]);
    expect(await numbers(p, await add(p, { phones: "080 2222 1111" }))).toEqual([["080 2222 1111", false]]);
    const list = (await p.page("/contacts")).html;
    for (const t of [">Mobile<", ">Phone<", "+919820033333", "080 2222 1111"]) expect(list).toContain(t);
    const edit = (await p.page(`/contacts/${id}/edit`)).html;
    expect(edit).toMatch(/name="mobile"[^>]*value="\+919820033333"|value="\+919820033333"[^>]*name="mobile"/);
    expect(await p.ok("GET", `contacts/${id}/vcard`)).toContain("TEL;TYPE=CELL,PREF:+919820033333");
    expect(await p.ok("GET", "contacts/export")).toContain("Mobile number,Phone numbers");
  });
  it("is the number WhatsApp messages go to, also after it was corrected", async () => {
    const p = await signUp("Write Co");
    await connect(p, "1000177");
    const id = await add(p, { mobile: "98200 77771", phones: "022 2345 6789" });
    const to = async () => {
      const { id: c } = await p.ok("POST", "conversations", { contactId: id });
      return (await p.ok("GET", "conversations?view=all")).data.find((x: { id: string }) => x.id === c).waId;
    };
    expect(await to()).toBe("919820077771");
    await p.ok("PATCH", `contacts/${id}`, { mobile: "98200 77772" });
    expect(await to()).toBe("919820077772");
  });
  it("keeps one mobile number when two contacts are merged", async () => {
    const p = await signUp("Merge Co");
    const [a, b] = [await add(p, { mobile: "9820055555" }), await add(p, { mobile: "9820066666" })];
    await p.ok("POST", `contacts/${a}/merge`, { sourceId: b });
    expect((await numbers(p, a)).map(([, main]) => main).sort()).toEqual([false, true]);
  });
  it("is found among the numbers saved before, by the same rule as in the app", async () => {
    const pg = new Client({ connectionString: process.env.DATABASE_URL });
    await pg.connect();
    try {
      await pg.query("BEGIN");
      // A copy of the table that only this connection sees, as it was before the change.
      await pg.query('CREATE TEMP TABLE "ContactMethod" (id text PRIMARY KEY, "contactId" text, kind text, value text, normalized text, "isPrimary" boolean) ON COMMIT DROP');
      const put = (contact: string, value: string, normalized: string, main: boolean, kind = "PHONE") => pg.query('INSERT INTO "ContactMethod" VALUES ($1, $2, $3, $4, $5, $6)', [randomUUID(), contact, kind, value, normalized, main]);
      const many = Array.from({ length: 400 }, () => String(6e9 + Math.floor(Math.random() * 4e9)));
      for (const n of many) await put(n, n, `+91${n}`, true);
      await put("two", "98200 11111", "+919820011111", false);
      await put("two", "98200 22222", "+919820022222", true);
      await put("uk", "+44 20 7946 0101", "+442079460101", true);
      await put("mail", "a@example.com", "a@example.com", true, "EMAIL");
      await pg.query(readFileSync("prisma/migrations/20261230220000_one_mobile_number/migration.sql", "utf8"));
      const { rows } = await pg.query('SELECT "contactId" AS c, value, "isPrimary" AS main FROM "ContactMethod"');
      for (const n of many) expect(rows.find((r) => r.c === n), n).toEqual({ c: n, main: Boolean(mobileOf(n)), value: mobileOf(n) ?? n });
      expect(rows.filter((r) => r.main && ["two", "uk", "mail"].includes(r.c)).map((r) => r.value).sort()).toEqual(["+919820022222", "a@example.com"]);
      expect(rows).toHaveLength(404);
    } finally {
      await pg.query("ROLLBACK");
      await pg.end();
    }
  });
});
