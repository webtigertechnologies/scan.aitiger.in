import { describe, expect, it } from "vitest";
import { loginName, numberProblem, prettyMobile, tenDigits } from "@/lib/mobile";
import { testLoginCode } from "@/server/env";

describe("mobile numbers", () => {
  it("accepts ten digits however they are pasted, and nothing else", () => {
    for (const v of ["9876543210", "98765 43210", "+91 98765-43210", "919876543210", "09876543210"]) expect(tenDigits(v), v).toBe("9876543210");
    for (const v of ["", "987654321", "98765432101", "1234567890", "5876543210", "+1 987 654 3210", "+9876543210", "449876543210"]) expect(tenDigits(v), v).toBeNull();
  });
  it("does not take an email address for a number", () => expect(tenDigits("old9876543210@example.com")).toBeNull());
  it("says what is wrong with a number", () => {
    expect(numberProblem("9876543210")).toBeNull();
    expect(numberProblem("")).toMatch(/10-digit/);
    expect(numberProblem("98765")).toMatch(/You have entered 5/);
    expect(numberProblem("5876543210")).toMatch(/start with 6, 7, 8 or 9/);
  });
  it("shows what an account signs in with", () => {
    expect(prettyMobile("+919876543210")).toBe("+91 98765 43210");
    expect(loginName({ email: null, phone: "+919876543210" })).toBe("+91 98765 43210");
    expect(loginName({ email: "a@b.example", phone: "+919876543210" })).toBe("a@b.example");
  });
});

describe("the fixed test code", () => {
  it("works on a public site only when that is asked for", () => expect(testLoginCode({ APP_URL: "https://app.aitiger.in", LOGIN_TEST_CODE: "123456", LOGIN_TEST_PUBLIC: true })).toBe("123456"));
  it("otherwise works only when the app's own address is this computer", () => {
    for (const u of ["https://localhost", "http://localhost:3000", "http://127.0.0.1:3000"]) expect(testLoginCode({ APP_URL: u, LOGIN_TEST_CODE: "123456", LOGIN_TEST_PUBLIC: false }), u).toBe("123456");
    for (const u of ["https://app.aitiger.in", "https://localhost.aitiger.in", "https://localhost.example", "http://10.0.0.5", "https://app.internal"]) expect(testLoginCode({ APP_URL: u, LOGIN_TEST_CODE: "123456", LOGIN_TEST_PUBLIC: false }), u).toBeNull();
    expect(testLoginCode({ APP_URL: "https://localhost", LOGIN_TEST_CODE: undefined, LOGIN_TEST_PUBLIC: true })).toBeNull();
  });
});
