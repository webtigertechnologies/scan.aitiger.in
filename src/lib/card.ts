/** The digital card: its shape and the small rules shared by the editor, its live preview and the public page. */

export type CardButton = { label: string; url: string };
export type CardProduct = { name: string; detail: string; price: string; url: string; imageId: string };
export type CardData = {
  name: string; title: string; about: string; city: string; region: string; country: string;
  media: "photo" | "video"; photoId: string; videoId: string;
  business: { name: string; logoId: string; industry: string; about: string; phone: string; email: string; website: string; address: string; hours: string };
  phone: string; whatsapp: string; email: string; website: string;
  socials: Record<SocialKey, string>;
  buttons: CardButton[];
  products: CardProduct[];
  gst: { number: string; show: boolean };
  pay: { upi: string; name: string; bank: string; account: string; ifsc: string; link: string };
  reviews: { url: string };
  inquiry: { on: boolean; title: string; email: boolean; message: boolean };
};

/** `base` turns a bare username into an address. `hosts` stops, say, an Instagram icon from leading somewhere else. */
export const SOCIALS = {
  linkedin: { name: "LinkedIn", base: "https://www.linkedin.com/in/", hosts: ["linkedin.com"] },
  instagram: { name: "Instagram", base: "https://www.instagram.com/", hosts: ["instagram.com"] },
  facebook: { name: "Facebook", base: "https://www.facebook.com/", hosts: ["facebook.com", "fb.com", "fb.me"] },
  x: { name: "X", base: "https://x.com/", hosts: ["x.com", "twitter.com"] },
  youtube: { name: "YouTube", base: "https://www.youtube.com/@", hosts: ["youtube.com", "youtu.be"] },
  telegram: { name: "Telegram", base: "https://t.me/", hosts: ["t.me", "telegram.me"] },
} as const;
export type SocialKey = keyof typeof SOCIALS;
export const SOCIAL_KEYS = Object.keys(SOCIALS) as SocialKey[];

export const EMPTY: CardData = {
  name: "", title: "", about: "", city: "", region: "", country: "", media: "photo", photoId: "", videoId: "",
  business: { name: "", logoId: "", industry: "", about: "", phone: "", email: "", website: "", address: "", hours: "" },
  phone: "", whatsapp: "", email: "", website: "",
  socials: { linkedin: "", instagram: "", facebook: "", x: "", youtube: "", telegram: "" },
  buttons: [], products: [],
  gst: { number: "", show: true },
  pay: { upi: "", name: "", bank: "", account: "", ifsc: "", link: "" },
  reviews: { url: "" },
  inquiry: { on: true, title: "", email: true, message: true },
};
export const EMPTY_PRODUCT: CardProduct = { name: "", detail: "", price: "", url: "", imageId: "" };

/** Fills in whatever a stored card lacks, so a field added later never breaks an older card. */
export function fullCard(raw: unknown): CardData {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<CardData>;
  return {
    ...EMPTY, ...r,
    business: { ...EMPTY.business, ...r.business },
    socials: { ...EMPTY.socials, ...r.socials },
    gst: { ...EMPTY.gst, ...r.gst },
    pay: { ...EMPTY.pay, ...r.pay },
    reviews: { ...EMPTY.reviews, ...r.reviews },
    inquiry: { ...EMPTY.inquiry, ...r.inquiry },
    buttons: r.buttons ?? [],
    products: (r.products ?? []).map((p) => ({ ...EMPTY_PRODUCT, ...p })),
  };
}
export const mediaIds = (c: CardData) => [c.photoId, c.videoId, c.business.logoId, ...c.products.map((p) => p.imageId)].filter(Boolean);
/** Only what the public page shows. A file or GST number that is switched off is not sent to visitors. */
export const visible = (c: CardData): CardData => ({
  ...c,
  photoId: c.media === "photo" ? c.photoId : "",
  videoId: c.media === "video" ? c.videoId : "",
  gst: c.gst.show ? c.gst : { ...c.gst, number: "" },
});

const hostIn = (url: string, hosts: readonly string[]) => {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return hosts.some((x) => h === x || h.endsWith(`.${x}`));
  } catch {
    return false;
  }
};
/** A full address from a username or a link. Null when it belongs to another site. */
export function socialUrl(key: SocialKey, raw: string): string | null {
  const v = raw.trim();
  if (!v) return "";
  const s = SOCIALS[key];
  if (/^@?[\w.-]+$/.test(v) && !s.hosts.some((h) => v.toLowerCase().endsWith(h))) return s.base + v.replace(/^@/, "");
  const url = /^https?:\/\//i.test(v) ? v.replace(/^http:/i, "https:") : `https://${v}`;
  return hostIn(url, s.hosts) ? url : null;
}
export function isGoogleReviewUrl(url: string) {
  if (hostIn(url, ["g.page", "maps.app.goo.gl", "share.google"])) return true;
  try {
    const u = new URL(url);
    return /^(www\.|search\.|maps\.)?google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(u.hostname) && u.protocol === "https:";
  } catch {
    return false;
  }
}

const STATES: Record<string, string> = { "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "25": "Daman and Diu", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "28": "Andhra Pradesh", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other territory" };
const B36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Checks how a GSTIN is written, including its check character. It cannot tell whether the registration exists or is active. */
export function checkGstin(raw: string): { ok: true; state: string } | { ok: false; why: string } {
  const v = raw.trim().toUpperCase();
  if (v.length !== 15) return { ok: false, why: "A GST number has 15 characters." };
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]{3}$/.test(v)) return { ok: false, why: "This is not how a GST number is written. Example: 27AAPFU0939F1ZV." };
  const state = STATES[v.slice(0, 2)];
  if (!state) return { ok: false, why: `No state uses the code ${v.slice(0, 2)}.` };
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(v[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (sum % 36)) % 36] === v[14] ? { ok: true, state } : { ok: false, why: "The last character does not match the rest. Check for a typing mistake." };
}

export const upiOk = (v: string) => /^[\w.-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$/.test(v);
export const upiLink = (id: string, name: string) => `upi://pay?pa=${id}&pn=${encodeURIComponent(name)}&cu=INR`;
export const telLink = (v: string) => `tel:${v.replace(/[^\d+]/g, "")}`;
export const waLink = (v: string) => `https://wa.me/${v.replace(/\D/g, "")}`;

/** The part of the page address made from a name, such as "sohan-singh". */
export const slugOf = (name: string) => {
  const s = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
  return s.length >= 3 ? s : s ? `${s}-card` : "my-card";
};

/** A bare domain name from whatever was pasted, or null. */
export function cleanHost(raw: string): string | null {
  try {
    const h = new URL(`https://${raw.trim().replace(/^https?:\/\//i, "")}`).hostname.toLowerCase().replace(/\.$/, "");
    return h.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(h) ? h : null;
  } catch {
    return null;
  }
}
/** A server on a private or local name, such as localhost, cannot receive visitors from the internet. */
export const isLocalHost = (h: string) => !h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || /\.(local|localhost|internal|test)$/.test(h);
export const VERIFY_PREFIX = "_card-verify";
