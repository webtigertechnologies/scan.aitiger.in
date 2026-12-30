type Card = { name: string; company?: string | null; title?: string | null; website?: string | null; mobile?: string | null; phones: string[]; emails: string[]; address?: { line?: string | null; city?: string | null; region?: string | null; country?: string | null } | null; note?: string };

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
/** Long lines are folded at 75 bytes, without splitting a character. */
function foldLine(line: string) {
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
    }
    cur += ch;
  }
  return [...out, cur].join("\r\n ");
}

export function vcard(c: Card) {
  const parts = c.name.trim().split(/\s+/);
  const last = parts.length > 1 ? parts.pop()! : "";
  const l = ["BEGIN:VCARD", "VERSION:3.0", `N:${esc(last)};${esc(parts.join(" "))};;;`, `FN:${esc(c.name)}`];
  if (c.company) l.push(`ORG:${esc(c.company)}`);
  if (c.title) l.push(`TITLE:${esc(c.title)}`);
  if (c.mobile) l.push(`TEL;TYPE=CELL,PREF:${esc(c.mobile)}`);
  c.phones.forEach((p) => l.push(`TEL;TYPE=${c.mobile === undefined ? "CELL" : "WORK,VOICE"}:${esc(p)}`));
  c.emails.forEach((e) => l.push(`EMAIL;TYPE=INTERNET:${esc(e)}`));
  if (c.website) l.push(`URL:${esc(c.website)}`);
  const a = c.address;
  if (a && (a.line || a.city || a.region || a.country)) l.push(`ADR;TYPE=WORK:;;${[a.line, a.city, a.region].map((x) => esc(x ?? "")).join(";")};;${esc(a.country ?? "")}`);
  if (c.note) l.push(`NOTE:${esc(c.note)}`);
  return [...l, "END:VCARD"].map(foldLine).join("\r\n") + "\r\n";
}
