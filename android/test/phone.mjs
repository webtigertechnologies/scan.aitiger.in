// Uses the test build of the app on a connected phone or emulator, against a local copy of the site.
// Screenshots go to out/. Run by .github/workflows/android.yml.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { _android } from "playwright-core";

const PKG = "in.aitiger.app";
mkdirSync("out", { recursive: true });
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 1e8 });
const sh = (c) => adb("shell", c).toString();
const shot = (name) => writeFileSync(`out/${name}.png`, adb("exec-out", "screencap", "-p"));
const top = () => sh("dumpsys activity activities").match(/topResumedActivity=.*?u0 (\S+)/)?.[1] ?? "";
const until = async (what, f, s = 40) => {
  for (const end = Date.now() + s * 1000; Date.now() < end; await sleep(700)) { const r = await f(); if (r) return r; }
  shot("failed");
  throw new Error(`Waited ${s} s for: ${what}. On top: ${top()}. On screen: ${words().slice(0, 1500)}`);
};
/** What a person sees, native parts included. */
const tree = () => { try { sh("uiautomator dump /sdcard/ui.xml"); return sh("cat /sdcard/ui.xml"); } catch { return ""; } };
const words = () => [...tree().matchAll(/(?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]).join(" | ");
const tap = (label, s) => until(`"${label}"`, () => {
  const m = tree().match(new RegExp(`<node[^>]*(?:text|content-desc)="(?:${label})"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, "i"));
  if (!m) return false;
  const [x1, y1, x2, y2] = m.slice(1).map(Number);
  sh(`input tap ${(x1 + x2) >> 1} ${(y1 + y2) >> 1}`);
  return true;
}, s);
const start = () => sh(`am start -W -n ${PKG}/.MainActivity`);
let failed = 0;
const step = async (name, f) => {
  try { console.log(`ok    ${name}`, (await f()) ?? ""); } catch (e) { failed++; try { shot(`failed-${failed}`); } catch {} console.log(`FAIL  ${name}\n      ${e.message}`); }
};

const [device] = await _android.devices();
device.setDefaultTimeout(40_000);
sh("settings put global window_animation_scale 0; settings put global transition_animation_scale 0");

await step("the live site opens in the app", async () => {
  adb("install", "-r", "out/live.apk");
  start();
  await until("the sign-in page", () => /Mobile number/.test(tree()), 90);
  await sleep(1500);
  shot("1-live-sign-in");
  sh(`pm clear ${PKG}`);
});

adb("reverse", "tcp:3000", "tcp:3000");
adb("install", "-r", "out/local.apk");
start();
let page = await (await device.webView({ pkg: PKG })).page();
await step("sign in with a mobile number and a code", async () => {
  await page.getByLabel(/Mobile number/).fill("9876543210");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator('input[autocomplete="one-time-code"]').fill("123456");
  await page.getByLabel("Your name").fill("Test Person");
  shot("2-name");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("http://localhost:3000/");
  await sleep(2500);
  shot("3-today");
});
await step("photograph a card with the phone's camera", async () => {
  await page.goto("http://localhost:3000/scans");
  await sleep(1500);
  shot("4-scans");
  await page.locator('input[type="file"]').first().tap();
  await until("the choice of camera or gallery", () => /Take a photo/.test(tree()));
  shot("5-camera-or-gallery");
  await tap("Take a photo");
  await until("the camera", () => /camera/i.test(top()));
  await sleep(4000);
  for (let i = 0; i < 4 && !/shutter/i.test(tree()); i++) { sh("input keyevent 4"); await sleep(1500); if (!/camera/i.test(top())) throw new Error("the camera closed"); }
  shot("6-camera");
  await tap("Shutter");
  await tap("Done", 60);
  await until("the app again", () => top().startsWith(PKG));
  const f = await until("the photo on the page", () => page.evaluate(() => { const f = document.querySelector('input[type="file"]').files[0]; return f && { type: f.type, size: f.size }; }));
  if (f.type !== "image/jpeg" || f.size < 5000) throw new Error(JSON.stringify(f));
  await page.locator("img.shot").scrollIntoViewIfNeeded();
  await sleep(1000);
  shot("7-photo-taken");
  await page.getByRole("button", { name: "Read card" }).click();
  await page.waitForURL(/\/scans\/.+/);
  await sleep(1500);
  shot("8-uploaded");
  return JSON.stringify(f);
});
await step("closing the choice leaves the button working", async () => {
  await page.goto("http://localhost:3000/scans");
  for (let i = 0; i < 2; i++) {
    await page.locator('input[type="file"]').first().tap();
    await until("the choice", () => /Choose from gallery/.test(tree()));
    sh("input keyevent 4");
    await sleep(1000);
  }
});
await step("save a contact in the phone", async () => {
  const r = await page.evaluate(async () => { const r = await fetch("/api/v1/contacts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Priya Sharma", company: "Example Foods", mobile: "9812345678" }) }); return { status: r.status, body: await r.json() }; });
  const id = r.body.id ?? r.body.data?.id;
  if (!id) throw new Error(JSON.stringify(r));
  await page.goto(`http://localhost:3000/contacts/${id}`);
  await sleep(1500);
  shot("9-contact");
  await page.getByRole("link", { name: "Save to phone" }).tap();
  const t = await until("the Contacts app", () => !top().startsWith(PKG) && top());
  await sleep(2000);
  shot("10-save-contact");
  sh("input keyevent 4");
  start();
  return t;
});
await step("a phone number opens the dialler", async () => {
  await page.locator('a[href^="tel:"]').first().tap();
  const t = await until("the dialler", () => !top().startsWith(PKG) && top());
  start();
  return t;
});
await step("an export and a file made on the page go to Downloads", async () => {
  await page.goto("http://localhost:3000/contacts");
  await page.getByRole("link", { name: "Export CSV" }).tap();
  await page.evaluate(() => { const url = URL.createObjectURL(new Blob(["<svg/>"], { type: "image/svg+xml" })); Object.assign(document.createElement("a"), { href: url, download: "me-qr.svg" }).click(); URL.revokeObjectURL(url); });
  return until("both files", () => { const l = sh("ls /sdcard/Download"); return /contacts-.*csv/.test(l) && /me-qr\.svg/.test(l) && l.trim().replace(/\s+/g, ", "); });
});
await step("Google sign-in explains itself", async () => {
  await page.evaluate(() => location.assign("https://accounts.google.com/o/oauth2/v2/auth"));
  await until("the explanation", () => /Use a browser for this step/.test(tree()));
  shot("11-google");
  await tap("OK");
});
await step("the Back button goes back a page, then leaves", async () => {
  await page.goto("http://localhost:3000/tasks");
  await sleep(1000);
  sh("input keyevent 4");
  await page.waitForURL(/\/contacts$/);
});
await step("no internet shows a page with Try again", async () => {
  adb("reverse", "--remove", "tcp:3000");
  page.evaluate(() => location.reload()).catch(() => {});
  await until("the offline page", () => /reach AITIGER/.test(tree()));
  shot("12-offline");
  adb("reverse", "tcp:3000", "tcp:3000");
  await tap("Try again");
  await until("the site again", () => /Export CSV/.test(tree()));
});
await step("still signed in after the app is closed", async () => {
  sh(`am force-stop ${PKG}`);
  start();
  await until("the Today page", () => /Follow-ups|Today|Good /.test(tree()) && !/Mobile number/.test(tree()), 60);
  await sleep(1500);
  shot("13-reopened");
});
await step("dark mode", async () => {
  sh("cmd uimode night yes");
  await sleep(3000);
  shot("14-dark");
  sh("cmd uimode night no");
});
writeFileSync("out/logcat.txt", sh("logcat -d | grep -iE 'aitiger|AndroidRuntime|FATAL' | tail -300"));
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
