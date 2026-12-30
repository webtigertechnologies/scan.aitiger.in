import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Person, signUp } from "../support/client";

const PASSWORD = "a long test password";
const run = (script: string, args: string[], input = "") => execFileSync("node", [`dist/${script}.js`, ...args], { stdio: "pipe", input }).toString();
const pg = new Client({ connectionString: process.env.DATABASE_URL });
const login = (p: Person, email: string, password: string) => p.call("POST", "auth/admin", { email, password });

describe("the administrators' own sign-in", () => {
  let boss: Person, customer: Person;
  beforeAll(async () => {
    await pg.connect();
    [boss, customer] = [await signUp("Head Office"), await signUp("A Customer")];
    for (const p of [boss, customer]) await pg.query('UPDATE "User" SET email = $1 WHERE phone = $2', [p.email, `+91${p.phone}`]);
    run("admin-grant", [boss.email]);
  });
  afterAll(() => pg.end());

  it("asks for a password that only the server command can first set, for administrators only", async () => {
    expect((await login(new Person(), boss.email, PASSWORD)).status).toBe(401);
    expect(() => run("admin-password", [customer.email], PASSWORD)).toThrow();
    expect(() => run("admin-password", [boss.email], "short")).toThrow();
    expect(run("admin-password", [boss.email], `${PASSWORD}\n`)).toContain("/admin/login");
    expect((await boss.call("GET", "me")).status).toBe(401); // signed out everywhere
  });

  it("gives everyone else the sign-in page", async () => {
    for (const p of [new Person(), customer]) expect((await p.page("/admin/people")).res.headers.get("location")).toContain("/admin/login");
    expect((await new Person().page("/admin/login")).html).toContain("Administrator sign-in");
  });

  it("lets the administrator in, and nobody with a wrong login", async () => {
    for (const [e, w] of [[boss.email, "wrong password"], [customer.email, PASSWORD], ["nobody@example.com", PASSWORD]] as const) {
      const r = await login(new Person(), e, w);
      expect([r.status, r.body.error.message]).toEqual([401, "The email or the password is not right."]);
    }
    const p = new Person();
    expect((await login(p, ` ${boss.email.toUpperCase()} `, PASSWORD)).status).toBe(200);
    expect((await p.page("/admin")).html).toContain("Newest workspaces");
    expect((await p.page("/admin/log")).html).toContain("Signed in to the panel:");
    expect((await p.page("/settings/account")).html).toContain("You are an administrator");
  });

  it("does not open the administrator's account with a mobile code", async () => {
    const p = new Person("x", boss.phone);
    const { id } = await p.ok("POST", "auth/code", { phone: boss.phone });
    expect((await p.call("POST", "auth/code/verify", { id, code: "123456" })).status).toBe(403);
    expect((await p.call("GET", "me")).status).toBe(401);
    expect(await new Person("x", customer.phone).enter()).toEqual({ ok: true });
  });

  it("changes the password only with the current one, and signs out other devices", async () => {
    const [here, there] = [new Person(), new Person()];
    for (const p of [here, there]) await login(p, boss.email, PASSWORD);
    const next = "another long password";
    expect((await here.call("PUT", "platform/password", { current: "wrong", next })).status).toBe(400);
    expect((await here.call("PUT", "platform/password", { current: PASSWORD, next: "short" })).status).toBe(422);
    expect((await customer.call("PUT", "platform/password", { current: PASSWORD, next })).status).toBe(404);
    await here.ok("PUT", "platform/password", { current: PASSWORD, next });
    expect((await here.call("GET", "platform/overview")).status).toBe(200);
    expect((await there.call("GET", "platform/overview")).status).toBe(401);
    expect((await login(new Person(), boss.email, PASSWORD)).status).toBe(401);
    expect((await login(new Person(), boss.email, next)).status).toBe(200);
  });
});
