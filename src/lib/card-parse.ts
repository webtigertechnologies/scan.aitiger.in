import { brokenMobile, fold, mobileOf } from "./normalize";

export type Side = "front" | "back";
export type Line = { text: string; confidence: number; side: Side; height?: number };
export type Field = { value: string; confidence: number; side: Side };
export const SINGLE_FIELDS = ["name", "company", "title", "website", "address", "city", "region", "country"] as const;
export type SingleField = (typeof SINGLE_FIELDS)[number];
export type Extraction = { fields: Partial<Record<SingleField, Field>>; phones: Field[]; emails: Field[]; issues: string[] };

/** Below this, a person must look at the field before the card is saved. */
export const LOW_CONFIDENCE = 0.75;

const EMAIL = /[\w.+-]+\s?@\s?[\w-]+(?:\s?\.\s?[\w-]+)+/g;
const EMAIL_ONE = /@/;
const PHONE = /(?:\+|00)?\(?\d[\d\s().-]{7,24}\d/g;
// With "www." or "https://" in front, any ending counts. A bare name needs a common one, or "Pvt.Ltd" would match.
const WEB = /\b(?:(?:https?:\/\/|www\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|org|net|io|ai|co|biz|info|tech|dev|app|store|shop|online|cloud|uk|us|ca|eu|de|fr|nl|ae|sg|my|hk|jp|au|nz|za))\b(?:\/\S*)?/i;
const TITLE = /\b(business development|founder|co-?founder|ceo|cto|cfo|coo|cmo|director|manager|head|president|vp|vice president|partner|engineer|developer|consultant|executive|officer|lead|architect|designer|analyst|proprietor|owner|sales|marketing|associate|advisor|chairman|secretary|specialist|coordinator|doctor|advocate|accountant|representative|trainer|professor|lecturer|teacher|principal|agent|broker|supervisor|superintendent|administrator|assistant|strategist|surgeon|physician|dentist|therapist|photographer|chef|trustee|promoter|distributor|technician|editor|counsel(?:l)?or)\b/i;
/** Endings that only a company has, so a title word beside one, as in "Raj Marketing Pvt Ltd", does not count. */
const LEGAL = /\b(pvt|private limited|ltd|limited|llp|inc|llc|corp|corporation|enterprises?|industries|traders|(?:&|and) (?:co|sons|company|associates))\b/i;
const COMPANY = /\b(pvt|private|ltd|limited|llp|inc|llc|corp|corporation|company|technologies|technology|solutions|services|industries|enterprises|group|systems|labs?|studios?|consulting|associates|exports?|traders|ventures|software|infotech|global|international|agency|bank|hospital|clinic|university|foundation|textiles?|mills?|motors?|electricals?|electronics|pharma|pharmaceuticals|chemicals?|jewellers?|builders|developers|constructions?|infra|infrastructure|logistics|transport|travels|tours|foods?|hotels?|restaurant|interiors?|furniture|garments|fashions?|printers|agencies|engineers|engineering works|steels?|plastics|packaging|polymers|academy|institute|school|college|realty|properties|finance|securities|insurance)\b/i;
const ADDRESS = /\b(road|rd|street|st|floor|flr|lane|nagar|sector|plot|block|tower|building|bldg|avenue|ave|suite|park|complex|marg|colony|phase|near|opp|dist|office no|shop no|unit|house|gali|chowk|bazar|bazaar|market|mall|plaza|extn|extension|enclave|vihar|estate|midc|gidc|industrial area|cross|main|layout|circle|highway|village|taluka|tehsil|po box)\b|\b\d{3}\s?\d{3}\b/i;
const CITIES = ["Mumbai", "Navi Mumbai", "Delhi", "New Delhi", "Bengaluru", "Bangalore", "Hyderabad", "Ahmedabad", "Chennai", "Kolkata", "Surat", "Pune", "Jaipur", "Lucknow", "Kanpur", "Nagpur", "Indore", "Thane", "Bhopal", "Visakhapatnam", "Patna", "Vadodara", "Ghaziabad", "Ludhiana", "Agra", "Nashik", "Faridabad", "Meerut", "Rajkot", "Varanasi", "Amritsar", "Noida", "Gurugram", "Gurgaon", "Chandigarh", "Mohali", "Coimbatore", "Kochi", "Dehradun", "Goa", "Mysuru", "Raipur", "Ranchi", "Guwahati", "Dubai", "Abu Dhabi", "Singapore", "London", "New York", "San Francisco", "Toronto", "Sydney", "Melbourne", "Berlin", "Paris"];
const STATES = ["Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Orissa", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Jammu & Kashmir", "Jammu and Kashmir", "Ladakh", "Puducherry"];
const PIN = /\b[1-9]\d{2}\s?\d{3}\b/;
/** Words of slogans and services. A line with one of them is not somebody's name. */
const NOT_A_NAME = /\b(we|our|your|the|and|of|for|with|in|all|quality|trust|trusted|service|design|designing|printing|digital|web|website|mobile|phone|email|office|address|contact|branch|since|best|new|your|home|authori[sz]ed|dealer|dealers|supplier|suppliers|manufacturers?|exporters?|importers?|wholesale|retail|products?|india|head|works?|development|visit|call|follow|scan|tax|gst|iso|certified|registered)\b/i;
const COUNTRIES = ["India", "United Arab Emirates", "UAE", "Singapore", "United Kingdom", "UK", "United States", "USA", "Canada", "Australia", "Germany", "France"];

const clean = (s: string) => s.replace(/[|_~*•·®™©℠]+/g, " ").replace(/^(?:e-?mail|mail|web(?:site)?|mob(?:ile)?|tel(?:ephone)?|phone|ph|cell|add(?:ress)?|designation|name|[emtwpao])\s*(?:no\.?\s*)?[:.]\s*/i, "").replace(/\s+/g, " ").trim();
const words = (s: string, list: string[]) => [...list].sort((a, b) => b.length - a.length).find((w) => new RegExp(`\\b${w}\\b`, "i").test(s));

/**
 * Turns OCR lines into contact fields using patterns alone. It only ever returns
 * text that is on the card: a field it cannot find is left out and reported.
 */
export function parseCard(lines: Line[]): Extraction {
  const out: Extraction = { fields: {}, phones: [], emails: [], issues: [] };
  const rest: (Line & { at: number })[] = [];
  const set = (k: SingleField, value: string, l: Line, certainty: number) => {
    const f = { value, confidence: round(l.confidence * certainty), side: l.side };
    if (!out.fields[k] || out.fields[k]!.confidence < f.confidence) out.fields[k] = f;
  };
  const pushUnique = (list: Field[], f: Field, key: (v: string) => string) => {
    const same = list.find((x) => key(x.value) === key(f.value));
    if (!same) list.push(f);
    else if (same.confidence < f.confidence) Object.assign(same, f);
  };

  for (const [at, l] of lines.entries()) {
    // A tax or registration number looks like a phone number, and a fax is of no use here.
    if (/\b(?:gst(?:in)?|cin|pan|iec|udyam|msme|reg(?:d|n)?\.? no)\b/i.test(l.text) && !EMAIL_ONE.test(l.text)) continue;
    let t = l.text.replace(/\b(?:tele)?fax\s*(?:no\.?)?\s*[:.-]?\s*(?:\+|\(|\d)[\d\s().-]{5,}\d/gi, " ");
    const mails = t.match(EMAIL) ?? [];
    for (const m of mails) {
      pushUnique(out.emails, { value: m.replace(/\s/g, "").toLowerCase(), confidence: round(l.confidence), side: l.side }, (v) => v);
      t = t.replace(m, " ");
    }
    for (const m of (t.match(PHONE) ?? []).flatMap(apart)) {
      const d = m.replace(/\D/g, "");
      if (d.length < 8 || d.length > 14) continue;
      pushUnique(out.phones, { value: m.trim(), confidence: round(l.confidence), side: l.side }, (v) => v.replace(/\D/g, "").slice(-10));
      t = t.replace(m, " ");
    }
    const w = t.match(WEB)?.[0];
    if (w) {
      set("website", w.toLowerCase(), l, 1);
      t = t.replace(w, " ");
    }
    t = clean(t);
    if (t.replace(/[^\p{L}]/gu, "").length >= 3) rest.push({ ...l, text: t, at });
  }

  const domain = (out.emails[0]?.value.split("@")[1] ?? out.fields.website?.value.replace(/^https?:\/\/|^www\./g, "") ?? "").split(".")[0] ?? "";
  const taken = new Set<Line>();
  const place = (t: string) => PIN.test(t) || Boolean(words(t, CITIES) ?? words(t, STATES) ?? words(t, COUNTRIES));
  let last: (typeof rest)[number] | undefined;
  for (const l of rest) {
    const role = LEGAL.test(l.text) || (TITLE.test(l.text) && !/\d/.test(l.text));
    // An address runs over several lines, and the later ones often hold only a district, a city or a state.
    const goesOn = last?.side === l.side && l.at === last.at + 1 && (/[,-]$/.test(last.text) || place(l.text));
    if (!role && ((ADDRESS.test(l.text) && /\d|,/.test(l.text)) || (goesOn && l.text.length < 90))) {
      last = l;
      const prev = out.fields.address;
      out.fields.address = prev && prev.side === l.side ? { value: `${prev.value.replace(/[\s,]+$/, "")}, ${l.text}`, confidence: Math.min(prev.confidence, round(l.confidence * 0.9)), side: l.side } : { value: l.text, confidence: round(l.confidence * 0.9), side: l.side };
      taken.add(l);
    }
    const city = words(l.text, CITIES);
    if (city) {
      set("city", city, l, 0.95);
      if (l.text.length < city.length + 25) taken.add(l);
    }
    const region = words(l.text, STATES);
    if (region && !(region === "Goa" && city)) set("region", region, l, 0.95);
    const country = words(l.text, COUNTRIES);
    if (country) set("country", country, l, 0.95);
  }
  // A town that is not in the list still stands right before its PIN code.
  const town = !out.fields.city && /(?:^|,)\s*([\p{L}][\p{L} ]{2,30}?)\s*[-–:,]?\s*[1-9]\d{2}\s?\d{3}\b/u.exec(out.fields.address?.value ?? "")?.[1];
  if (town && !words(town, STATES) && !ADDRESS.test(town)) out.fields.city = { ...out.fields.address!, value: town.trim(), confidence: round(out.fields.address!.confidence * 0.9) };
  if (out.fields.address) out.fields.address.value = out.fields.address.value.replace(/[\s,]+$/, "");
  // "Priya Sharma, Director" on one line is two fields.
  for (const l of [...rest]) {
    const [, left, right] = /^(.{4,40}?)\s*(?:[,|(/]|\s[-–]\s)\s*(.{2,60}?)\)?$/.exec(l.text) ?? [];
    if (taken.has(l) || !left || !right || !PERSON.test(left) || TITLE.test(left) || COMPANY.test(l.text)) continue;
    const degree = /^(?:[A-Z][A-Za-z.]{0,5}[\s,]*)+$/.test(right) && !TITLE.test(right);
    if (!degree && !TITLE.test(right)) continue;
    rest.splice(rest.indexOf(l), 1, { ...l, text: left }, ...(degree ? [] : [{ ...l, text: right, at: l.at + 0.5 }]));
  }
  const free = () => rest.filter((l) => !taken.has(l));
  for (const l of free()) {
    const byDomain = domain.length > 3 && !/gmail|yahoo|outlook|hotmail|rediff/.test(domain) && (fold(l.text).startsWith(fold(domain)) || fold(domain).startsWith(fold(l.text))) && fold(l.text).length > 3;
    if ((COMPANY.test(l.text) || byDomain) && !(TITLE.test(l.text) && !byDomain && !LEGAL.test(l.text))) {
      // A small sign such as ® beside a name lowers the reader's confidence. The same name in the email address settles it.
      const sure = byDomain && fold(l.text) === fold(domain) ? { ...l, confidence: Math.max(l.confidence, 0.9) } : l;
      set("company", l.text, sure, byDomain || LEGAL.test(l.text) ? 1 : 0.92);
      taken.add(l);
    }
  }
  const titles: number[] = [];
  for (const l of free()) {
    if (TITLE.test(l.text) && l.text.length < 60) {
      titles.push(l.at);
      set("title", l.text, l, 0.95);
      taken.add(l);
    }
  }
  const people = free().filter((l) => PERSON.test(l.text) && !NOT_A_NAME.test(l.text));
  const local = out.emails[0]?.value.split("@")[0]?.replace(/[^a-z]/g, "") ?? "";
  const scored = people
    .map((l) => ({ l, hit: l.text.toLowerCase().split(/\s+/).some((w) => w.length > 2 && local.includes(w)), above: titles.some((t) => t > l.at && t <= l.at + 1) }))
    .sort((a, b) => Number(b.hit) - Number(a.hit) || Number(b.above) - Number(a.above) || (b.l.height ?? 0) - (a.l.height ?? 0));
  if (scored[0]) set("name", scored[0].l.text, scored[0].l, scored[0].hit ? 1 : scored[0].above ? 0.95 : scored.length === 1 ? 0.88 : 0.7);
  if (scored.length > 1 && !scored[0]!.hit && !scored[0]!.above) out.issues.push(`More than one line could be the name: ${scored.slice(0, 3).map((s) => s.l.text).join(", ")}.`);
  // A mobile number is what people call and write to, so it goes before a landline.
  out.phones = [...out.phones.filter((p) => mobileOf(p.value)), ...out.phones.filter((p) => !mobileOf(p.value))];
  return finish(out);
}

const PERSON = /^(?:(?:mr|mrs|ms|dr|er|shri|smt|ca|adv|prof)\.?\s*)?[\p{Lu}][\p{L}.'-]*(?:\s+[\p{Lu}][\p{L}.'-]*){1,3}$/u;
/** Two mobile numbers printed side by side read as one long one. */
const apart = (m: string) => (m.replace(/\D/g, "").length > 14 ? (m.match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g) ?? []) : [m]);
const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;

/** Adds the plain-language issues that the review screen and WhatsApp reply show. */
export function finish(e: Extraction): Extraction {
  const label: Record<string, string> = { name: "Name", company: "Company", title: "Job title", website: "Website", address: "Address", city: "City", region: "State", country: "Country" };
  if (!e.fields.name) e.issues.push("No name was found on the card.");
  if (!e.phones.length && !e.emails.length) e.issues.push("No phone number or email was found.");
  else if (!e.phones.some((p) => mobileOf(p.value))) e.issues.push("No Indian mobile number was found.");
  // A misread digit must not be saved unseen, because people write to this number.
  e.phones = e.phones.map((p) => (brokenMobile(p.value) ? { ...p, confidence: Math.min(p.confidence, 0.5) } : p));
  for (const [k, f] of Object.entries(e.fields)) if (f && f.confidence < LOW_CONFIDENCE) e.issues.push(`${label[k]} is uncertain: "${f.value}".`);
  for (const f of [...e.phones, ...e.emails]) if (f.confidence < LOW_CONFIDENCE) e.issues.push(`Check this one: "${f.value}".`);
  return e;
}

/** Joins two sides. A real disagreement is reported rather than settled silently. */
export function combine(front: Extraction, back: Extraction | null): Extraction {
  if (!back) return front;
  const out: Extraction = { fields: { ...front.fields }, phones: [...front.phones], emails: [...front.emails], issues: [] };
  for (const k of SINGLE_FIELDS) {
    const [f, b] = [front.fields[k], back.fields[k]];
    if (!b) continue;
    if (!f) out.fields[k] = b;
    else if (fold(f.value) !== fold(b.value) && !fold(f.value).includes(fold(b.value)) && !fold(b.value).includes(fold(f.value))) {
      if (k === "address" || k === "city") continue;
      const best = f.confidence >= b.confidence ? f : b;
      out.fields[k] = { ...best, confidence: Math.min(best.confidence, 0.5) };
      out.issues.push(`Front and back disagree on ${k}: "${f.value}" or "${b.value}".`);
    } else if (b.confidence > f.confidence) out.fields[k] = b;
  }
  for (const p of back.phones) if (!out.phones.some((x) => x.value.replace(/\D/g, "").slice(-10) === p.value.replace(/\D/g, "").slice(-10))) out.phones.push(p);
  for (const m of back.emails) if (!out.emails.some((x) => x.value === m.value)) out.emails.push(m);
  return finish(out);
}
