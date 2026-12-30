"use client";
import { useRouter } from "next/navigation";
import { createContext, type InputHTMLAttributes, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { type CardData, checkGstin, EMPTY_PRODUCT, SOCIAL_KEYS, SOCIALS, VERIFY_PREFIX } from "@/lib/card";
import { CardView, Qr } from "./card-view";
import { ActionButton, ActionForm, ApiError, call, Copy, messageOf } from "./client";
import { shrink } from "./scans";
import { Badge, Field, Head } from "./ui";

type Domain = { host: string; token: string; verified: boolean; pointsHere: boolean; problem: string | null; checked: string | null };
type Props = { start: CardData; slug: string; published: boolean; views: number; base: string; domain: Domain | null; server: { host: string; addresses: string[]; local: boolean } };

const SECTIONS = [
  { id: "personal", name: "Personal details", sub: "Who you are, and your photo or video.", keys: ["name", "title", "about", "city", "region", "country", "media", "photoId", "videoId"] },
  { id: "business", name: "Business details", sub: "The company people reach through you.", keys: ["business"] },
  { id: "links", name: "Social and contact links", sub: "Each one you fill in becomes a button on your card.", keys: ["phone", "whatsapp", "email", "website", "socials"] },
  { id: "buttons", name: "Custom action buttons", sub: "Send people anywhere: a brochure, a booking page, a video.", keys: ["buttons"] },
  { id: "products", name: "Products and services", sub: "What you offer, in the order you want it seen.", keys: ["products"] },
  { id: "gst", name: "GST number", sub: "Shows customers your GST registration number.", keys: ["gst"] },
  { id: "pay", name: "Payment details", sub: "Let customers pay you from your card.", keys: ["pay"] },
  { id: "reviews", name: "Google reviews", sub: "Send happy customers to your Google reviews.", keys: ["reviews"] },
  { id: "inquiry", name: "Inquiry form", sub: "Each inquiry becomes a contact here, and you get an alert.", keys: ["inquiry"] },
  { id: "address", name: "Profile link and domain", sub: "Your personal link, QR code and own domain.", keys: ["slug"] },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

// ───────── Fields are named by their place in the card, such as "business.name" or "products.0.price" ─────────
type Path = string;
type Any = Record<string, unknown>;
const read = (o: unknown, p: Path): unknown => p.split(".").reduce<unknown>((x, k) => (x as Any)?.[k], o);
function write(o: CardData, p: Path, v: unknown): CardData {
  const out = structuredClone(o);
  const keys = p.split(".");
  const last = keys.pop()!;
  (read(out, keys.join(".")) as Any | undefined ?? (out as unknown as Any))[last] = v;
  return out;
}
const Edit = createContext<{ card: CardData; set: (p: Path, v: unknown) => void; errors: Record<string, string> }>(null!);

function In({ p, label, hint, area, wide, ...rest }: { p: Path; label: string; hint?: ReactNode; area?: boolean; wide?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const { card, set, errors } = useContext(Edit);
  const bad = errors[p];
  const props = { value: String(read(card, p) ?? ""), "aria-invalid": bad ? true : undefined };
  return (
    <Field label={label} wide={wide || area} hint={bad ? <span className="bad-hint" role="alert">{bad}</span> : hint}>
      {area ? <textarea {...props} maxLength={rest.maxLength} placeholder={rest.placeholder} onChange={(e) => set(p, e.target.value)} /> : <input {...rest} {...props} onChange={(e) => set(p, e.target.value)} />}
    </Field>
  );
}
function Tick({ p, children }: { p: Path; children: ReactNode }) {
  const { card, set } = useContext(Edit);
  return <label className="check"><input type="checkbox" checked={Boolean(read(card, p))} onChange={(e) => set(p, e.target.checked)} /><span>{children}</span></label>;
}
const file = (id: string) => `/api/v1/attachments/${id}`;

function Upload({ p, use, label, hint }: { p: Path; use: "photo" | "logo" | "product" | "video"; label: string; hint: string }) {
  const { card, set } = useContext(Edit);
  const [s, setS] = useState<{ busy?: boolean; error?: string }>({});
  const id = String(read(card, p) ?? "");
  async function send(f: File | undefined) {
    if (!f || s.busy) return;
    setS({ busy: true });
    try {
      const d = new FormData();
      d.set("file", use === "video" ? f : await shrink(f));
      d.set("use", use);
      set(p, (await call<{ id: string }>("POST", "profile/media", d)).id);
      setS({});
    } catch (e) {
      setS({ error: messageOf(e) });
    }
  }
  return (
    <div className="drop wide" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void send(e.dataTransfer.files[0]); }}>
      <div className="row">
        {id && use !== "video" && <img className="pic" src={file(id)} alt={`${label} in use`} />}
        <div className="grow"><Field label={label} hint={hint}><input type="file" accept={use === "video" ? "video/mp4" : "image/jpeg,image/png,image/webp"} disabled={s.busy} onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ""; }} /></Field></div>
      </div>
      {s.busy && <p className="small soft" role="status">Uploading…</p>}
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      {id && !s.busy && <div><button type="button" className="btn sm" onClick={() => set(p, "")}>Remove {label.toLowerCase()}</button></div>}
    </div>
  );
}

function Rows<T>({ p, blank, max, add, name, children }: { p: "buttons" | "products"; blank: T; max: number; add: string; name: string; children: (at: string) => ReactNode }) {
  const { card, set } = useContext(Edit);
  const list = card[p] as T[];
  const move = (i: number, to: number) => { const l = [...list]; l.splice(to, 0, ...l.splice(i, 1)); set(p, l); };
  return (
    <>
      {list.map((_, i) => (
        <fieldset key={i} className="item">
          <legend>{name} {i + 1}</legend>
          <div className="fields">{children(`${p}.${i}`)}</div>
          <div className="row">
            <button type="button" className="btn sm" disabled={i === 0} onClick={() => move(i, i - 1)}>Move up</button>
            <button type="button" className="btn sm" disabled={i === list.length - 1} onClick={() => move(i, i + 1)}>Move down</button>
            <button type="button" className="btn sm danger" onClick={() => set(p, list.filter((_, j) => j !== i))}>Remove</button>
          </div>
        </fieldset>
      ))}
      {!list.length && <p className="soft">None yet.</p>}
      <div><button type="button" className="btn" disabled={list.length >= max} onClick={() => set(p, [...list, structuredClone(blank)])}>{add}</button></div>
    </>
  );
}

function DownloadQr({ name }: { name: string }) {
  const go = () => {
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(document.getElementById("card-qr")!)], { type: "image/svg+xml" }));
    Object.assign(document.createElement("a"), { href: url, download: `${name}-qr.svg` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <button type="button" className="btn sm" onClick={go}>Download QR code</button>;
}

function DomainBox({ domain: d, server }: Pick<Props, "domain" | "server">) {
  const sub = d ? d.host.split(".").length > 2 : false;
  const row = (type: string, name: string, value: string) => <tr key={type + value}><td><strong>{type}</strong></td><td><div className="row"><span className="mono">{name}</span><Copy text={name} /></div></td><td><div className="row"><span className="mono">{value}</span><Copy text={value} /></div></td></tr>;
  return (
    <section className="stack">
      <hr />
      <div className="row between"><h3>Your own domain</h3>{d && <Badge s={d.verified && d.pointsHere ? "ACTIVE" : "PENDING"} label={d.verified && d.pointsHere ? "Connected" : d.verified ? "Ownership confirmed" : "Waiting for DNS"} />}</div>
      <p className="soft">Open your card at an address you own, such as card.yourcompany.com. A domain that already shows a website cannot show your card too, so use a new subdomain in that case.</p>
      {server.local && <p className="note warn">This app is running on a private address ({server.host}), so no domain can lead to it yet. You can add your domain now and finish once the app is on a public server.</p>}
      {!d ? (
        <ActionForm to="profile/domain" method="PUT" submit="Add domain"><Field label="Domain"><input name="host" placeholder="card.yourcompany.com" autoCapitalize="none" spellCheck={false} required /></Field></ActionForm>
      ) : (
        <>
          <p className="strong mono">{d.host}</p>
          <p>Add {server.local ? "this record" : "these records"} where you manage the domain&apos;s DNS, then check.</p>
          <div className="scroll"><table><thead><tr><th>Type</th><th>Name</th><th>Value</th></tr></thead><tbody>
            {row("TXT", `${VERIFY_PREFIX}.${d.host}`, d.token)}
            {!server.local && (sub || !server.addresses.length ? row("CNAME", d.host, server.host) : server.addresses.map((a) => row("A", d.host, a)))}
          </tbody></table></div>
          <p className="small soft">The TXT record proves that the domain is yours{server.local ? "." : ", and the other one leads visitors here. Some providers want only the part of the name before your domain. HTTPS is set up on the first visit."}</p>
          {d.problem && <p className="note warn" role="status">{d.problem}</p>}
          {d.checked && <p className="small soft">Last checked {d.checked}.</p>}
          <div className="row"><ActionButton to="profile/domain/check" className="btn primary">Check now</ActionButton><ActionButton to="profile/domain" method="DELETE" confirm="Visitors will no longer reach your card there. Remove it?" className="btn">Remove domain</ActionButton></div>
        </>
      )}
    </section>
  );
}

export function CardEditor({ start, slug: startSlug, published, views, base, domain, server }: Props) {
  const router = useRouter();
  const [card, setCard] = useState(start);
  const [slug, setSlug] = useState(startSlug);
  const [saved, setSaved] = useState({ card: start, slug: startSlug });
  const [at, setAt] = useState<SectionId | "preview">("personal");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [s, setS] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  const now = useRef({ card, slug });
  useEffect(() => { now.current = { card, slug }; });
  const dirty = slug !== saved.slug || JSON.stringify(card) !== JSON.stringify(saved.card);
  useEffect(() => {
    if (!dirty) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [dirty]);

  const set = (p: Path, v: unknown) => {
    // An upload can finish after more typing, so this always builds on the newest card.
    setCard((c) => write(c, p, v));
    // Errors of a list are named by position, and removing or moving a row changes the positions.
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== p && !k.startsWith(`${p}.`))));
    setS({});
  };
  async function save(publish?: boolean) {
    if (s.busy) return;
    setS({ busy: true });
    const sent = now.current;
    try {
      if (dirty) {
        const r = await call<{ card: CardData; slug: string }>("PUT", "profile", sent);
        setSaved(r);
        setErrors({});
        // Show the tidied values, unless the person has typed on in the meantime.
        if (now.current.card === sent.card) setCard(r.card);
        if (now.current.slug === sent.slug) setSlug(r.slug);
      }
      if (publish !== undefined) await call("POST", "profile/publish", { published: publish });
      setS({ ok: publish ? "Your card is live." : publish === false ? "Your card is hidden. Only you can see it here." : published ? "Saved. Your live card is up to date." : "Saved." });
      router.refresh();
    } catch (e) {
      const found = e instanceof ApiError && Array.isArray(e.details) ? (e.details as { field: string; message: string }[]).map((x) => ({ ...x, field: x.field.replace(/^card\./, "") })) : [];
      setErrors(Object.fromEntries(found.map((x) => [x.field, x.message])));
      const where = SECTIONS.find((x) => (x.keys as readonly string[]).includes(found[0]?.field.split(".")[0] ?? ""));
      if (where) setAt(where.id);
      setS({ error: found[0] ? `Not saved. ${where ? `${where.name}: ` : ""}${found[0].message}` : messageOf(e) });
    }
  }

  const live = domain?.verified && domain.pointsHere ? `https://${domain.host}` : base + saved.slug;
  const wanted = live === base + saved.slug ? base + slug : live;
  const short = (u: string) => u.replace(/^https?:\/\//, "");
  const here = SECTIONS.find((x) => x.id === at) ?? SECTIONS[0];
  const gst = card.gst.number ? checkGstin(card.gst.number) : null;
  const wrong = (keys: readonly string[]) => Object.keys(errors).some((e) => keys.includes(e.split(".")[0]!));

  return (
    <Edit.Provider value={{ card, set, errors }}>
      <Head title="My profile" sub={<>Your digital card at <span className="mono">{short(wanted)}</span></>}>
        <Badge s={published ? "ACTIVE" : "PENDING"} label={published ? "Live" : "Not published"} />
        {published && <a className="btn" href={live} target="_blank" rel="noreferrer">Open card</a>}
        <button type="button" className="btn" disabled={s.busy} onClick={() => save(!published)}>{published ? "Unpublish" : "Publish"}</button>
        <button type="button" className="btn primary" disabled={s.busy || !dirty} onClick={() => save()}>{s.busy ? "Saving…" : dirty ? "Save" : "Saved"}</button>
      </Head>
      {s.error && <p className="note bad" role="alert">{s.error}</p>}
      {s.ok && <p className="note good" role="status">{s.ok}</p>}
      <div className="editor" data-at={at}>
        <nav aria-label="Card sections">
          {SECTIONS.map((x) => <button key={x.id} type="button" aria-current={here.id === x.id && at !== "preview" ? "true" : undefined} onClick={() => setAt(x.id)}>{x.name}{wrong(x.keys) && <span className="count" aria-label="needs correcting">!</span>}</button>)}
          <button type="button" className="only-small" aria-current={at === "preview" ? "true" : undefined} onClick={() => setAt("preview")}>Preview</button>
        </nav>
        <section className="card stack form" aria-label={here.name}>
          <div className="stack-s"><h2>{here.name}</h2><p className="soft">{here.sub}</p></div>
          {here.id === "personal" && (
            <>
              <div className="fields">
                <In p="name" label="Name" maxLength={100} required /><In p="title" label="Job title" placeholder="Founder, designer, sales head" maxLength={150} />
                <In p="city" label="City" maxLength={100} /><In p="region" label="State" maxLength={100} /><In p="country" label="Country" maxLength={100} />
                <In p="about" label="About you" area maxLength={2000} />
              </div>
              <fieldset className="pick"><legend>At the top of the card</legend>{(["photo", "video"] as const).map((m) => <label key={m} className="check"><input type="radio" name="media" checked={card.media === m} onChange={() => set("media", m)} /><span>{m === "photo" ? "Photo" : "Video"}</span></label>)}</fieldset>
              {card.media === "photo" ? <Upload key="photo" p="photoId" use="photo" label="Photo" hint="JPG, PNG or WebP, up to 5 MB. It is cropped to 500 by 500 pixels." /> : <Upload key="video" p="videoId" use="video" label="Video" hint="MP4, up to 20 MB. A short introduction works best." />}
            </>
          )}
          {here.id === "business" && (
            <>
              <div className="fields">
                <In p="business.name" label="Business name" maxLength={150} /><In p="business.industry" label="Field of business" placeholder="Interior design" maxLength={100} />
                <In p="business.phone" label="Business phone" type="tel" maxLength={30} /><In p="business.email" label="Business email" type="email" />
                <In p="business.website" label="Business website" inputMode="url" wide />
                <In p="business.address" label="Address" hint="Opens in Google Maps when tapped." area maxLength={500} /><In p="business.hours" label="Opening hours" placeholder={"Monday to Saturday, 10 am to 7 pm"} area maxLength={300} /><In p="business.about" label="About the business" area maxLength={2000} />
              </div>
              <Upload p="business.logoId" use="logo" label="Logo" hint="JPG, PNG or WebP, up to 5 MB." />
            </>
          )}
          {here.id === "links" && (
            <div className="fields">
              <In p="phone" label="Phone" type="tel" maxLength={30} /><In p="whatsapp" label="WhatsApp number" type="tel" hint="With the country code, such as 91 for India." maxLength={30} />
              <In p="email" label="Email" type="email" /><In p="website" label="Website" inputMode="url" />
              {SOCIAL_KEYS.map((k) => <In key={k} p={`socials.${k}`} label={SOCIALS[k].name} placeholder="Username or link" autoCapitalize="none" />)}
            </div>
          )}
          {here.id === "buttons" && <Rows p="buttons" name="Button" add="Add a button" max={10} blank={{ label: "", url: "" }}>{(r) => <><In p={`${r}.label`} label="Text on the button" placeholder="Book a meeting" maxLength={40} /><In p={`${r}.url`} label="Link" inputMode="url" placeholder="https://" /></>}</Rows>}
          {here.id === "products" && <Rows p="products" name="Item" add="Add a product or service" max={30} blank={EMPTY_PRODUCT}>{(r) => <><In p={`${r}.name`} label="Name" maxLength={100} /><In p={`${r}.price`} label="Price" placeholder="₹4,999 or On request" maxLength={40} /><In p={`${r}.detail`} label="Description" area maxLength={500} /><In p={`${r}.url`} label="Link" inputMode="url" placeholder="https://" wide /><Upload p={`${r}.imageId`} use="product" label="Picture" hint="JPG, PNG or WebP, up to 5 MB. It is cropped to 4 by 3." /></>}</Rows>}
          {here.id === "gst" && (
            <>
              <In p="gst.number" label="GST number (GSTIN)" maxLength={15} autoCapitalize="characters" spellCheck={false} placeholder="27AAPFU0939F1ZV" />
              {gst && (gst.ok ? <p className="note good" role="status">The number is written correctly and belongs to {gst.state}.</p> : !errors["gst.number"] && <p className="note warn" role="status">{gst.why}</p>)}
              <Tick p="gst.show">Show the GST number on my card</Tick>
              <p className="small soft">This checks the number itself, not the government&apos;s register. To see whether a registration is active, <a href="https://services.gst.gov.in/services/searchtp" target="_blank" rel="noreferrer noopener">search on the GST portal</a>.</p>
            </>
          )}
          {here.id === "pay" && (
            <>
              <p className="note warn">Everything here is public once your card is live. Never enter a PIN, password or card number.</p>
              <div className="fields">
                <In p="pay.upi" label="UPI ID" placeholder="name@bank" hint="Your card shows a QR code for it." autoCapitalize="none" spellCheck={false} /><In p="pay.name" label="Account holder" maxLength={150} />
                <In p="pay.bank" label="Bank" maxLength={100} /><In p="pay.account" label="Account number" inputMode="numeric" maxLength={34} /><In p="pay.ifsc" label="IFSC" maxLength={11} autoCapitalize="characters" />
                <In p="pay.link" label="Payment page" inputMode="url" placeholder="https://" wide />
              </div>
            </>
          )}
          {here.id === "reviews" && <In p="reviews.url" label="Google review link" inputMode="url" placeholder="https://g.page/r/…/review" hint="In your Google Business Profile, choose Ask for reviews and copy the link." />}
          {here.id === "inquiry" && (
            <>
              <Tick p="inquiry.on">Show an inquiry form on my card</Tick>
              {card.inquiry.on && <><In p="inquiry.title" label="Heading" placeholder="Send an inquiry" maxLength={80} /><p>The form always asks for a name and a mobile number.</p><Tick p="inquiry.email">Also ask for an email address</Tick><Tick p="inquiry.message">Also ask for a message</Tick></>}
            </>
          )}
          {here.id === "address" && (
            <>
              <Field label="Your card's address" hint={errors.slug ? <span className="bad-hint" role="alert">{errors.slug}</span> : published ? "If you change this, the old link and printed QR codes stop working." : "3 to 40 letters, numbers or hyphens."}>
                <span className="prefixed"><span className="mono">{short(base)}</span><input value={slug} aria-invalid={errors.slug ? true : undefined} maxLength={40} autoCapitalize="none" spellCheck={false} onChange={(e) => { setSlug(e.target.value); setErrors({}); setS({}); }} /></span>
              </Field>
              {published ? (
                <div className="pay"><Qr id="card-qr" text={`${live}?s=qr`} label="QR code for your card" /><div className="stack-s"><span className="mono">{live}</span><div className="row"><Copy text={live} label="Copy link" /><DownloadQr name={saved.slug} /><a className="btn sm" href={`https://wa.me/?text=${encodeURIComponent(`${live}?s=wa`)}`} target="_blank" rel="noreferrer noopener">Share on WhatsApp</a></div><p className="small soft">Opened {views} {views === 1 ? "time" : "times"}. Visitors are counted but not identified.</p></div></div>
              ) : <p className="note">Your card is private. Choose <strong>Publish</strong> to open the link and get a QR code.</p>}
              <DomainBox domain={domain} server={server} />
            </>
          )}
        </section>
        <aside className="live" aria-label="Live preview">
          <div><strong>Live preview</strong><div className="small soft clip">{short(wanted)}</div></div>
          {/* Links and the form do nothing here. Scrolling still works. */}
          <div className="screen" tabIndex={0} role="group" aria-label="Preview of your card"><div inert><CardView card={card} slug={slug} media={file} preview /></div></div>
        </aside>
      </div>
    </Edit.Provider>
  );
}
