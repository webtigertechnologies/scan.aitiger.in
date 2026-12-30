import { emailOf, google, GoogleError, type GoogleProvider, isGoogleProvider, PROVIDERS } from "../adapters/google";
import { type CrmConfig, type CrmKey, type CrmRecord, CRMS, isCrm } from "../adapters/crm";
import { nameFor } from "@/lib/prefs";
import { audit, type Actor } from "../audit";
import type { Ctx } from "../auth/session";
import { decrypt, encrypt, readState, sha256, signState } from "../crypto";
import { db, type Prisma } from "../db";
import { AppError, badRequest, notFound, PermanentError } from "../errors";
import { enqueue } from "../queues";
import { contactInclude, type FullContact, mobileIn, phonesIn } from "./contacts";
import { queueSync } from "./events";
import { revokeGoogle } from "./mailbox";
import { prefsOf } from "./prefs";

type Conn = Prisma.IntegrationConnectionGetPayload<object>;
const secretCtx = (orgId: string, provider: string) => `oauth:${orgId}:${provider}`;

export const providerName = (p: string) => (isGoogleProvider(p) ? PROVIDERS[p].name : isCrm(p) ? CRMS[p].name : p);

export async function connection(orgId: string, provider: string) {
  if (!isGoogleProvider(provider) && !isCrm(provider)) throw notFound("Integration");
  const c = await db.integrationConnection.findUnique({ where: { organisationId_provider: { organisationId: orgId, provider } } });
  if (!c || c.status === "DISCONNECTED") throw new AppError(409, "not_connected", `${providerName(provider)} is not connected.`);
  return c;
}

export const oauthState = (ctx: Ctx, provider: GoogleProvider) => signState({ org: ctx.orgId, user: ctx.userId, session: ctx.sessionId, provider });

export async function finishGoogle(ctx: Ctx, code: string, state: string) {
  const s = readState(state);
  // The state is tied to this browser session, so a link from someone else cannot attach their account here.
  if (!s || s.session !== ctx.sessionId || s.org !== ctx.orgId || !isGoogleProvider(s.provider ?? "")) throw badRequest("This connection attempt has expired. Start again.");
  const provider = s.provider as GoogleProvider;
  const t = await google.exchange(code);
  if (!t.scope.split(" ").includes(PROVIDERS[provider].scope)) throw badRequest(`${PROVIDERS[provider].name} access was not ticked on Google's screen. Start again and allow it.`);
  if (!t.refresh_token) throw badRequest("Google did not grant lasting access. Remove this app at myaccount.google.com/permissions and connect again.");
  const email = emailOf(t);
  const cx = secretCtx(ctx.orgId, provider);
  const old = await db.integrationConnection.findUnique({ where: { organisationId_provider: { organisationId: ctx.orgId, provider } } });
  const sameAccount = old?.accountEmail === email;
  const data = { status: "CONNECTED", statusReason: null, accountEmail: email, accessTokenEnc: encrypt(t.access_token, cx), refreshTokenEnc: encrypt(t.refresh_token, cx), tokenExpiresAt: new Date(Date.now() + t.expires_in * 1000), scopes: t.scope.split(" "), connectedById: ctx.userId };
  const c = await db.integrationConnection.upsert({
    where: { organisationId_provider: { organisationId: ctx.orgId, provider } },
    create: { ...data, organisationId: ctx.orgId, provider },
    update: { ...data, ...(sameAccount ? {} : { config: {} }) },
  });
  // Ids from another Google account mean nothing in this one.
  if (!sameAccount) await db.externalLink.deleteMany({ where: { connectionId: c.id } });
  await audit(ctx, "integration.connected", { type: "integration", id: c.id }, { provider });
  return provider;
}

async function accessToken(c: Conn): Promise<string> {
  if (isCrm(c.provider)) return crmToken(c, c.provider);
  const cx = secretCtx(c.organisationId, c.provider);
  if (c.accessTokenEnc && c.tokenExpiresAt && c.tokenExpiresAt.getTime() > Date.now() + 60_000) return decrypt(c.accessTokenEnc, cx);
  try {
    const t = await google.refresh(decrypt(c.refreshTokenEnc!, cx));
    await db.integrationConnection.update({ where: { id: c.id }, data: { accessTokenEnc: encrypt(t.access_token, cx), tokenExpiresAt: new Date(Date.now() + t.expires_in * 1000) } });
    return t.access_token;
  } catch (e) {
    // "unauthorized_client" means that an administrator has moved to another Google app since.
    if (e instanceof GoogleError && ["invalid_grant", "unauthorized_client"].includes(e.reason ?? "")) {
      await db.integrationConnection.update({ where: { id: c.id }, data: { status: "ACTION_NEEDED", statusReason: "Google access expired or was removed. Reconnect to continue." } });
      throw new PermanentError("Google access expired or was removed.");
    }
    throw e;
  }
}

// ───────── Other CRMs ─────────

async function crmToken(c: Conn, provider: CrmKey): Promise<string> {
  const cx = secretCtx(c.organisationId, provider);
  if (c.accessTokenEnc && c.tokenExpiresAt && c.tokenExpiresAt.getTime() > Date.now() + 60_000) return decrypt(c.accessTokenEnc, cx);
  try {
    const t = await CRMS[provider].token(JSON.parse(decrypt(c.refreshTokenEnc!, cx)));
    await db.integrationConnection.update({ where: { id: c.id }, data: { accessTokenEnc: encrypt(t.access, cx), tokenExpiresAt: new Date(Date.now() + t.seconds * 1000), config: { ...(c.config as object), base: t.base } } });
    c.config = { ...(c.config as object), base: t.base };
    return t.access;
  } catch (e) {
    if (e instanceof GoogleError && e.reason === "invalid_grant") {
      await needsAttention(c, provider);
      throw new PermanentError(`${CRMS[provider].name} no longer accepts the stored access.`);
    }
    throw e;
  }
}
const needsAttention = (c: Conn, provider: CrmKey) => db.integrationConnection.update({ where: { id: c.id }, data: { status: "ACTION_NEEDED", statusReason: `${CRMS[provider].name} no longer accepts the stored access. Connect it again to continue.` } });

/** Checks the details with the CRM first, so "connected" always means that it answered. */
export async function connectCrm(ctx: Ctx, provider: string, input: Record<string, string>) {
  if (!isCrm(provider)) throw notFound("Integration");
  const crm = CRMS[provider];
  const { secret, token, account } = await crm.connect(input).catch((e) => {
    throw e instanceof GoogleError && e.status > 0 && e.status < 500 ? badRequest(`${crm.name} refused these details: ${e.message}`) : e instanceof GoogleError ? badRequest(e.message) : e;
  });
  const cx = secretCtx(ctx.orgId, provider);
  const where = { organisationId_provider: { organisationId: ctx.orgId, provider } };
  const old = await db.integrationConnection.findUnique({ where });
  const config = { account: account.id, base: token.base } satisfies CrmConfig;
  const data = { status: "CONNECTED", statusReason: null, accountEmail: account.name, accessTokenEnc: encrypt(token.access, cx), refreshTokenEnc: encrypt(JSON.stringify(secret), cx), tokenExpiresAt: new Date(Date.now() + token.seconds * 1000), scopes: [], connectedById: ctx.userId, config };
  const c = await db.integrationConnection.upsert({ where, create: { ...data, organisationId: ctx.orgId, provider }, update: data });
  // Record ids from another account mean nothing in this one.
  if ((old?.config as Partial<CrmConfig> | undefined)?.account !== account.id) await db.externalLink.deleteMany({ where: { connectionId: c.id } });
  await audit(ctx, "integration.connected", { type: "integration", id: c.id }, { provider });
}

const toRecord = (c: FullContact): CrmRecord => {
  const parts = c.name.trim().split(/\s+/);
  const first = (k: string) => c.methods.find((m) => m.kind === k)?.normalized;
  const a = c.addresses[0];
  return { first: parts.length > 1 ? parts.slice(0, -1).join(" ") : undefined, last: parts.at(-1)!, company: c.company ?? undefined, title: c.title ?? undefined, website: c.website ?? undefined, email: first("EMAIL"), mobile: mobileIn(c.methods)?.normalized, phone: (phonesIn(c.methods)[0] ?? mobileIn(c.methods))?.normalized, city: a?.city ?? undefined, country: a?.country ?? undefined };
};
/** One way: from here to the CRM. An empty field here never blanks a field there. */
async function syncCrm(c: Conn, provider: CrmKey, contact: FullContact) {
  const record = toRecord(contact);
  const contentHash = sha256(JSON.stringify(record));
  const link = await db.externalLink.findUnique({ where: { connectionId_contactId: { connectionId: c.id, contactId: contact.id } } });
  if (link?.contentHash === contentHash) return;
  const access = await crmToken(c, provider);
  const externalId = await CRMS[provider].save({ access, base: (c.config as CrmConfig).base }, record, link?.externalId ?? null);
  await saveLink(c, { contactId: contact.id }, { externalId, contentHash });
}

export async function disconnectProvider(a: Actor, provider: string) {
  const c = await connection(a.orgId, provider);
  const token = c.refreshTokenEnc && isGoogleProvider(provider) ? decrypt(c.refreshTokenEnc, secretCtx(c.organisationId, c.provider)) : null;
  await db.integrationConnection.update({ where: { id: c.id }, data: { status: "DISCONNECTED", accessTokenEnc: null, refreshTokenEnc: null, tokenExpiresAt: null, statusReason: null } });
  await db.syncJob.updateMany({ where: { connectionId: c.id, status: "PENDING" }, data: { status: "CANCELLED" } });
  await audit(a, "integration.disconnected", { type: "integration", id: c.id }, { provider });
  const revoked = token ? await revokeGoogle(c.accountEmail, token) : true;
  return { revoked };
}

// ───────── Google Sheets ─────────

export const SHEET_COLUMNS: Record<string, { label: string; get: (c: FullContact) => string }> = {
  name: { label: "Name", get: (c) => c.name },
  company: { label: "Company", get: (c) => c.company ?? "" },
  title: { label: "Job title", get: (c) => c.title ?? "" },
  mobile: { label: "Mobile number", get: (c) => mobileIn(c.methods)?.normalized ?? "" },
  phone: { label: "Phone numbers", get: (c) => phonesIn(c.methods).map((m) => m.normalized).join(", ") },
  email: { label: "Email", get: (c) => c.methods.filter((m) => m.kind === "EMAIL").map((m) => m.normalized).join(", ") },
  website: { label: "Website", get: (c) => c.website ?? "" },
  city: { label: "City", get: (c) => c.addresses[0]?.city ?? "" },
  country: { label: "Country", get: (c) => c.addresses[0]?.country ?? "" },
  event: { label: "Event", get: (c) => c.event ?? "" },
  leadStatus: { label: "Lead status", get: (c) => c.leadStatus },
  tags: { label: "Tags", get: (c) => c.tags.map((t) => t.tag.name).join(", ") },
  added: { label: "Added", get: (c) => c.createdAt.toISOString().slice(0, 10) },
};
const DEFAULT_COLUMNS = ["name", "company", "title", "mobile", "phone", "email", "city", "event", "leadStatus", "tags", "added"];
export type SheetConfig = { spreadsheetId: string; url: string; title: string; tab: string; columns: string[] };
const ID_HEADER = "Record ID (do not edit)";
const range = (tab: string, r: string) => encodeURIComponent(`'${tab.replace(/'/g, "''")}'!${r}`);
const col = (n: number): string => (n < 26 ? String.fromCharCode(65 + n) : col(Math.floor(n / 26) - 1) + col(n % 26));

export async function configureSheet(ctx: Ctx, i: { sheet?: string; tab?: string; columns?: string[] }) {
  const c = await connection(ctx.orgId, "google_sheets");
  const token = await accessToken(c);
  const old = c.config as Partial<SheetConfig>;
  const columns = i.columns?.filter((k) => k in SHEET_COLUMNS) ?? old.columns ?? DEFAULT_COLUMNS;
  if (!columns.length) throw badRequest("Choose at least one column.");
  type Sheet = { spreadsheetId: string; spreadsheetUrl: string; properties: { title: string }; sheets: { properties: { title: string } }[] };
  let s: Sheet;
  if (i.sheet) {
    const id = /\/d\/([\w-]{20,})/.exec(i.sheet)?.[1] ?? (/^[\w-]{20,}$/.test(i.sheet) ? i.sheet : null);
    if (!id) throw badRequest("Paste the full link of a Google Sheet.");
    s = await google.api<Sheet>(token, "GET", `sheets.googleapis.com/v4/spreadsheets/${id}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`).catch((e) => {
      throw e instanceof GoogleError && e.status < 500 ? badRequest("That sheet could not be opened with the connected Google account.") : e;
    });
  } else if (old.spreadsheetId) {
    s = { spreadsheetId: old.spreadsheetId, spreadsheetUrl: old.url!, properties: { title: old.title! }, sheets: [{ properties: { title: old.tab! } }] };
  } else {
    s = await google.api<Sheet>(token, "POST", "sheets.googleapis.com/v4/spreadsheets", { properties: { title: `${ctx.org.name} contacts` }, sheets: [{ properties: { title: "Contacts" } }] });
  }
  const tab = i.tab || (i.sheet ? s.sheets[0]!.properties.title : (old.tab ?? s.sheets[0]!.properties.title));
  if (i.sheet && !s.sheets.some((x) => x.properties.title === tab)) throw badRequest(`That sheet has no tab called "${tab}".`);
  const first = await google.api<{ values?: string[][] }>(token, "GET", `sheets.googleapis.com/v4/spreadsheets/${s.spreadsheetId}/values/${range(tab, "1:1")}`);
  const header = first.values?.[0];
  if (header?.length && header[0] !== ID_HEADER) throw badRequest(`The tab "${tab}" already has other content. Choose an empty tab, so nothing is overwritten.`);
  await google.api(token, "PUT", `sheets.googleapis.com/v4/spreadsheets/${s.spreadsheetId}/values/${range(tab, `A1:${col(columns.length)}1`)}?valueInputOption=RAW`, { values: [[ID_HEADER, ...columns.map((k) => SHEET_COLUMNS[k]!.label)]] });
  const config: SheetConfig = { spreadsheetId: s.spreadsheetId, url: s.spreadsheetUrl, title: s.properties.title, tab, columns };
  await db.integrationConnection.update({ where: { id: c.id }, data: { config } });
  await db.externalLink.updateMany({ where: { connectionId: c.id }, data: { contentHash: null } });
  await audit(ctx, "integration.configured", { type: "integration", id: c.id }, { sheet: config.title, tab });
  return config;
}

async function syncSheetRow(c: Conn, contact: FullContact) {
  const cfg = c.config as Partial<SheetConfig>;
  if (!cfg.spreadsheetId || !cfg.tab || !cfg.columns) throw new PermanentError("No sheet has been chosen yet.");
  const row = [contact.id, ...cfg.columns.map((k) => SHEET_COLUMNS[k]!.get(contact))];
  const contentHash = sha256(JSON.stringify(row));
  const link = await db.externalLink.findUnique({ where: { connectionId_contactId: { connectionId: c.id, contactId: contact.id } } });
  if (link?.contentHash === contentHash) return;
  const token = await accessToken(c);
  const base = `sheets.googleapis.com/v4/spreadsheets/${cfg.spreadsheetId}/values`;
  // Rows move when people sort a sheet, so find the row by its id every time.
  const ids = await google.api<{ values?: string[][] }>(token, "GET", `${base}/${range(cfg.tab, "A:A")}`);
  const at = ids.values?.findIndex((r) => r[0] === contact.id) ?? -1;
  // RAW keeps every value as text, so nothing in a contact can run as a formula.
  if (at >= 0) await google.api(token, "PUT", `${base}/${range(cfg.tab, `A${at + 1}:${col(row.length - 1)}${at + 1}`)}?valueInputOption=RAW`, { values: [row] });
  else await google.api(token, "POST", `${base}/${range(cfg.tab, "A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: [row] });
  await saveLink(c, { contactId: contact.id }, { externalId: contact.id, contentHash });
}

async function saveLink(c: Conn, key: { contactId: string } | { taskId: string }, data: { externalId: string; etag?: string | null; contentHash?: string | null }) {
  const where = "contactId" in key ? { connectionId_contactId: { connectionId: c.id, contactId: key.contactId } } : { connectionId_taskId: { connectionId: c.id, taskId: key.taskId } };
  await db.externalLink.upsert({ where, create: { ...data, ...key, connectionId: c.id, organisationId: c.organisationId }, update: data });
}

// ───────── Google Contacts ─────────

type Person = { resourceName: string; etag: string; names?: { displayName?: string; unstructuredName?: string }[]; organizations?: { name?: string; title?: string }[]; phoneNumbers?: { value?: string }[]; emailAddresses?: { value?: string }[] };
const PERSON_FIELDS = "names,organizations,phoneNumbers,emailAddresses";

/** Saved under the name style of whoever connected the Google account. */
const styled = async (c: Conn, contact: FullContact) => toPerson({ ...contact, name: nameFor((await prefsOf(c.organisationId, c.connectedById)).nameFormat, contact) });
const toPerson = (c: FullContact) => ({
  names: [{ unstructuredName: c.name }],
  organizations: c.company || c.title ? [{ name: c.company ?? undefined, title: c.title ?? undefined }] : [],
  phoneNumbers: c.methods.filter((m) => m.kind === "PHONE").map((m) => ({ value: m.normalized, type: m.isPrimary ? "mobile" : "work" })),
  emailAddresses: c.methods.filter((m) => m.kind === "EMAIL").map((m) => ({ value: m.normalized })),
});

async function syncPerson(c: Conn, contact: FullContact, force: boolean) {
  const body = await styled(c, contact);
  const contentHash = sha256(JSON.stringify(body));
  const link = await db.externalLink.findUnique({ where: { connectionId_contactId: { connectionId: c.id, contactId: contact.id } } });
  if (link?.contentHash === contentHash && !force) return;
  if (link?.conflict && !force) return;
  const token = await accessToken(c);
  if (link) {
    const now = await google.api<Person>(token, "GET", `people.googleapis.com/v1/${link.externalId}?personFields=${PERSON_FIELDS}`).catch((e) => {
      if (e instanceof GoogleError && e.status === 404) return null;
      throw e;
    });
    if (now) {
      if (now.etag !== link.etag && !force) {
        // Someone changed it in Google since the last sync. A person decides which version stays.
        await db.externalLink.update({ where: { id: link.id }, data: { conflict: { name: now.names?.[0]?.displayName ?? null, company: now.organizations?.[0]?.name ?? null, phones: now.phoneNumbers?.map((p) => p.value ?? "") ?? [], emails: now.emailAddresses?.map((p) => p.value ?? "") ?? [] } } });
        return;
      }
      const p = await google.api<Person>(token, "PATCH", `people.googleapis.com/v1/${link.externalId}:updateContact?updatePersonFields=${PERSON_FIELDS}&personFields=${PERSON_FIELDS}`, { ...body, etag: now.etag });
      await clearConflict(link.id, p.etag, contentHash);
      return;
    }
  }
  const p = await google.api<Person>(token, "POST", `people.googleapis.com/v1/people:createContact?personFields=${PERSON_FIELDS}`, { ...body, externalIds: [{ value: contact.id, type: "AITIGER" }] });
  await saveLink(c, { contactId: contact.id }, { externalId: p.resourceName, etag: p.etag, contentHash });
}

const clearConflict = (id: string, etag: string, contentHash: string) => db.$executeRaw`UPDATE "ExternalLink" SET conflict = NULL, etag = ${etag}, "contentHash" = ${contentHash}, "updatedAt" = now() WHERE id = ${id}`;

/** "ours" overwrites Google. "theirs" keeps Google's version there and stops flagging it. */
export async function resolveConflict(ctx: Ctx, linkId: string, keep: "ours" | "theirs") {
  const link = await db.externalLink.findFirst({ where: { id: linkId, organisationId: ctx.orgId }, include: { connection: true, contact: { include: contactInclude } } });
  if (!link?.contact) throw notFound("Conflict");
  if (keep === "ours") return syncPerson(link.connection, link.contact, true);
  const now = await google.api<Person>(await accessToken(link.connection), "GET", `people.googleapis.com/v1/${link.externalId}?personFields=${PERSON_FIELDS}`);
  await clearConflict(link.id, now.etag, sha256(JSON.stringify(await styled(link.connection, link.contact))));
}

// ───────── Google Calendar ─────────

type CalEvent = { id: string; etag: string; status?: string; start?: { dateTime?: string } };
/** Calendar ids allow only 0-9 and a-v. A fixed id per task makes a repeated create harmless. */
const eventId = (taskId: string) => sha256(`task:${taskId}`).slice(0, 40);

async function syncEvent(c: Conn, taskId: string, force: boolean) {
  const t = await db.task.findFirst({ where: { id: taskId, organisationId: c.organisationId }, include: { contact: { select: { name: true } } } });
  const link = await db.externalLink.findUnique({ where: { connectionId_taskId: { connectionId: c.id, taskId } } });
  const base = "www.googleapis.com/calendar/v3/calendars/primary/events";
  const wanted = t && t.dueAt && t.status !== "CANCELLED";
  if (!wanted) {
    if (!link) return;
    await google.api(await accessToken(c), "DELETE", `${base}/${link.externalId}`).catch((e) => {
      if (!(e instanceof GoogleError && (e.status === 404 || e.status === 410))) throw e;
    });
    await db.externalLink.delete({ where: { id: link.id } });
    return;
  }
  const body = {
    summary: `${t.status === "DONE" ? "✓ " : ""}${t.title}`,
    description: t.contact ? `Contact: ${t.contact.name}` : undefined,
    start: { dateTime: t.dueAt!.toISOString() },
    end: { dateTime: new Date(t.dueAt!.getTime() + 30 * 60_000).toISOString() },
  };
  const contentHash = sha256(JSON.stringify(body));
  if (!force && (link?.contentHash === contentHash || link?.conflict)) return;
  const token = await accessToken(c);
  const id = link?.externalId ?? eventId(taskId);
  if (!link) {
    const made = await google.api<CalEvent>(token, "POST", base, { ...body, id }).catch((e) => {
      if (e instanceof GoogleError && e.status === 409) return null;
      throw e;
    });
    const ev = made ?? (await google.api<CalEvent>(token, "PUT", `${base}/${id}`, { ...body, status: "confirmed" }));
    return saveLink(c, { taskId }, { externalId: ev.id, etag: ev.etag, contentHash });
  }
  const now = await google.api<CalEvent>(token, "GET", `${base}/${id}`);
  if (now.etag !== link.etag && !force) {
    await db.externalLink.update({ where: { id: link.id }, data: { conflict: { start: now.start?.dateTime ?? null, status: now.status ?? null } } });
    return;
  }
  const ev = await google.api<CalEvent>(token, "PATCH", `${base}/${id}`, { ...body, status: "confirmed" }, { "if-match": now.etag });
  await clearConflict(link.id, ev.etag, contentHash);
}

/** "ours" writes our time to the calendar. "theirs" moves the task to the calendar's time. */
export async function resolveCalendarConflict(ctx: Ctx, linkId: string, keep: "ours" | "theirs") {
  const link = await db.externalLink.findFirst({ where: { id: linkId, organisationId: ctx.orgId, taskId: { not: null } }, include: { connection: true } });
  if (!link?.taskId) throw notFound("Conflict");
  if (keep === "ours") return syncEvent(link.connection, link.taskId, true);
  const { updateTask } = await import("./tasks");
  const now = await google.api<CalEvent>(await accessToken(link.connection), "GET", `www.googleapis.com/calendar/v3/calendars/primary/events/${link.externalId}`);
  await clearConflict(link.id, now.etag, "");
  if (now.status === "cancelled") await updateTask(ctx, link.taskId, { status: "CANCELLED" });
  else if (now.start?.dateTime) await updateTask(ctx, link.taskId, { dueAt: new Date(now.start.dateTime) });
}

/** Worker side. */
export async function runSync(jobId: string, lastAttempt: boolean) {
  const claimed = await db.syncJob.updateMany({ where: { id: jobId, status: { in: ["PENDING", "FAILED"] } }, data: { status: "RUNNING", attempts: { increment: 1 } } });
  if (!claimed.count) return;
  const job = await db.syncJob.findUniqueOrThrow({ where: { id: jobId }, include: { connection: true } });
  const c = job.connection;
  try {
    if (c.status !== "CONNECTED") throw new PermanentError("The integration is not connected.");
    if (job.entityType === "task") await syncEvent(c, job.entityId, false);
    else {
      const contact = await db.contact.findFirst({ where: { id: job.entityId, organisationId: c.organisationId, archivedAt: null }, include: contactInclude });
      if (contact && c.provider === "google_sheets") await syncSheetRow(c, contact);
      if (contact && c.provider === "google_contacts") await syncPerson(c, contact, false);
      if (contact && isCrm(c.provider)) await syncCrm(c, c.provider, contact);
    }
    await db.syncJob.update({ where: { id: jobId }, data: { status: "DONE", error: null } });
    await db.integrationConnection.update({ where: { id: c.id }, data: { lastSyncAt: new Date() } });
  } catch (e) {
    const permanent = e instanceof PermanentError || (e instanceof GoogleError && !e.transient && e.status !== 401);
    const final = lastAttempt || permanent;
    await db.syncJob.update({ where: { id: jobId }, data: { status: final ? "FAILED" : "PENDING", error: (e as Error).message.slice(0, 500) } });
    if (e instanceof GoogleError && e.status === 401) {
      // A fresh token is made for the next try. If that is refused as well, a person has to connect again.
      if (final && isCrm(c.provider)) await needsAttention(c, c.provider);
      else await db.integrationConnection.update({ where: { id: c.id }, data: { tokenExpiresAt: null } });
    }
    throw permanent ? new PermanentError((e as Error).message) : e;
  }
}

export async function syncAll(ctx: Ctx, provider: string) {
  const c = await connection(ctx.orgId, provider);
  const type = provider === "google_calendar" ? "task" : "contact";
  const rows = type === "task" ? await db.task.findMany({ where: { organisationId: ctx.orgId, dueAt: { gte: new Date() }, status: { in: ["OPEN", "IN_PROGRESS"] } }, select: { id: true }, take: 2000 }) : await db.contact.findMany({ where: { organisationId: ctx.orgId, archivedAt: null }, select: { id: true }, take: 5000 });
  for (const r of rows) await queueSync(ctx.orgId, type, r.id, [c.provider]);
  return rows.length;
}

export async function retrySync(orgId: string, id: string) {
  const r = await db.syncJob.updateMany({ where: { id, organisationId: orgId, status: "FAILED" }, data: { status: "PENDING", error: null } });
  if (!r.count) throw badRequest("Only failed syncs can be retried.");
  await enqueue("sync", "sync", { orgId, id });
}
