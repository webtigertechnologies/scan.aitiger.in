/** Local stand-ins for a mail server, Microsoft, HubSpot, Zoho CRM and Salesforce. */
import { createServer } from "node:net";

type Json = Record<string, unknown>;
type Answer = { status?: number; body: unknown };
export type SentMail = { from: string; to: string[]; user: string; text: string };

/** Enough of SMTP to sign in and take a message. The password "wrong" is refused. */
export function startSmtp(port: number, mails: SentMail[]) {
  const s = createServer((c) => {
    let [buf, user, from, inData] = ["", "", "", false];
    let to: string[] = [];
    const say = (t: string) => c.write(`${t}\r\n`);
    const login = (b64: string) => {
      const [, u, p] = Buffer.from(b64, "base64").toString().split("\0");
      user = u ?? "";
      say(p === "wrong" ? "535 5.7.8 Bad credentials" : "235 OK");
    };
    c.on("error", () => {});
    c.on("data", (d) => {
      buf += d.toString();
      for (;;) {
        const end = buf.indexOf(inData ? "\r\n.\r\n" : "\r\n");
        if (end < 0) return;
        const line = buf.slice(0, end);
        buf = buf.slice(end + (inData ? 5 : 2));
        if (inData) { mails.push({ from, to, user, text: line }); [inData, to] = [false, []]; say("250 OK"); continue; }
        if (/^EHLO/i.test(line)) say("250-mock\r\n250 AUTH PLAIN");
        else if (/^AUTH PLAIN /i.test(line)) login(line.slice(11));
        else if (/^MAIL FROM/i.test(line)) { from = /<(.*?)>/.exec(line)![1]!; say("250 OK"); }
        else if (/^RCPT TO/i.test(line)) { const a = /<(.*?)>/.exec(line)![1]!; if (a.startsWith("nobody")) say("550 No such user"); else { to.push(a); say("250 OK"); } }
        else if (/^DATA/i.test(line)) { inData = true; say("354 Go on"); }
        else if (/^QUIT/i.test(line)) { say("221 Bye"); c.end(); }
        else say("250 OK");
      }
    });
    say("220 mock ESMTP");
  });
  s.listen(port, "127.0.0.1");
  return s;
}

export function crmMock(mails: SentMail[]) {
  let n = 500;
  let msRefresh = "";
  const hub = new Map<string, Record<string, string>>();
  const zoho = new Map<string, Record<string, string>>();
  const sf = new Map<string, Record<string, string>>();
  const byEmail = (m: Map<string, Record<string, string>>, k: string, v?: string) => (v ? [...m].find(([, r]) => r[k] === v)?.[0] : undefined);
  const hosts: [RegExp, (method: string, path: string, q: URLSearchParams, token: string | null, body: Json | null, form: URLSearchParams, raw: string) => Answer][] = [
    [/^login\.microsoftonline\.com$/, (_m, _p, _q, _t, _b, form) => {
      if (form.get("client_secret") === "wrong-secret") return { status: 401, body: { error: "invalid_client" } };
      const good = form.get("grant_type") === "authorization_code" ? form.get("code") === "ms-code" : form.get("refresh_token") === msRefresh;
      if (!good) return { status: 400, body: { error: "invalid_grant" } };
      msRefresh = `ms-refresh-${++n}`;
      return { body: { access_token: "ms-access", refresh_token: msRefresh, expires_in: 3600 } };
    }],
    [/^graph\.microsoft\.com$/, (_m, path, _q, token, _b, _f, raw) => {
      if (token !== "ms-access") return { status: 401, body: { error: { message: "No access" } } };
      if (path === "v1.0/me") return { body: { displayName: "Outlook Person", mail: "Person@outlook.example" } };
      const text = Buffer.from(raw, "base64").toString();
      mails.push({ from: "microsoft", to: [/^To: (.*)$/m.exec(text)![1]!.trim()], user: "microsoft", text });
      return { status: 202, body: {} };
    }],
    [/^api\.hubapi\.com$/, (method, path, _q, token, body) => {
      if (!token?.startsWith("hub-")) return { status: 401, body: { message: "Authentication credentials not found." } };
      if (path === "account-info/v3/details") return { body: { portalId: 4242 } };
      if (method === "GET") return { body: { results: [] } };
      const props = body!.properties as Record<string, string>;
      const id = path.split("/")[4];
      if (method === "PATCH") return hub.has(id!) ? (hub.set(id!, { ...hub.get(id!), ...props }), { body: { id } }) : { status: 404, body: { message: "resource not found" } };
      const known = byEmail(hub, "email", props.email);
      if (known) return { status: 409, body: { message: `Contact already exists. Existing ID: ${known}` } };
      hub.set(String(++n), props);
      return { status: 201, body: { id: String(n) } };
    }],
    [/^accounts\.zoho/, (_m, _p, _q, _t, _b, form) => {
      if (form.get("code") ? form.get("code") !== "zoho-code" : form.get("refresh_token") !== "zoho-refresh") return { body: { error: "invalid_code" } };
      return { body: { access_token: "zoho-access", ...(form.get("code") ? { refresh_token: "zoho-refresh" } : {}), api_domain: "https://www.zohoapis.in", expires_in: 3600 } };
    }],
    [/^www\.zohoapis\.in$/, (method, path, _q, token, body) => {
      if (token !== "Zoho-oauthtoken zoho-access") return { status: 401, body: { code: "INVALID_TOKEN", message: "invalid oauth token" } };
      if (method === "GET") return { status: 204, body: null };
      const row = (body!.data as Record<string, string>[])[0]!;
      const last = path.split("/")[3];
      const id = method === "PUT" ? last! : (last === "upsert" && byEmail(zoho, "Email", row.Email)) || String(++n);
      if (method === "PUT" && !zoho.has(id)) return { status: 400, body: { data: [{ status: "error", code: "INVALID_DATA", message: "the id given seems to be invalid" }] } };
      if (!row.Last_Name) return { status: 400, body: { data: [{ status: "error", code: "MANDATORY_NOT_FOUND", message: "required field not found" }] } };
      zoho.set(id, { ...zoho.get(id), ...row });
      return { body: { data: [{ status: "success", code: "SUCCESS", details: { id } }] } };
    }],
    [/\.my\.salesforce\.com$/, (method, path, q, token, body, form) => {
      if (path === "services/oauth2/token") return form.get("client_secret") === "sf-secret" ? { body: { access_token: "sf-access", instance_url: "https://acme.my.salesforce.com" } } : { status: 400, body: { error: "invalid_client", error_description: "invalid client credentials" } };
      if (token !== "sf-access") return { status: 401, body: [{ errorCode: "INVALID_SESSION_ID", message: "Session expired" }] };
      if (path.endsWith("/describe")) return { body: { createable: true } };
      if (path.endsWith("/query")) { const id = byEmail(sf, "Email", /Email = '(.*?)'/.exec(q.get("q")!)?.[1]); return { body: { records: id ? [{ Id: id }] : [] } }; }
      const id = path.split("/")[5];
      const row = body as Record<string, string>;
      if (method === "PATCH") return sf.has(id!) ? (sf.set(id!, { ...sf.get(id!), ...row }), { status: 204, body: null }) : { status: 404, body: [{ errorCode: "NOT_FOUND", message: "gone" }] };
      if (!row.LastName || !row.Company) return { status: 400, body: [{ errorCode: "REQUIRED_FIELD_MISSING", message: "Required fields are missing" }] };
      sf.set(`00Q${++n}`, row);
      return { status: 201, body: { id: `00Q${n}`, success: true } };
    }],
  ];
  return {
    find: (host: string) => hosts.find(([r]) => r.test(host))?.[1],
    /** As if the person removed the app's access at Microsoft. */
    forgetMicrosoft: () => { msRefresh = "gone"; },
    state: () => ({ mails, hubspot: [...hub.values()], zoho: [...zoho.values()], salesforce: [...sf.values()] }),
  };
}
