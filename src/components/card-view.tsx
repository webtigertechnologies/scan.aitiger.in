import { create } from "qrcode";
import type { ReactNode } from "react";
import { type CardData, checkGstin, SOCIAL_KEYS, SOCIALS, socialUrl, telLink, upiLink, upiOk, waLink } from "@/lib/card";
import { InquiryForm } from "./card-inquiry";

/** A QR code as SVG, so the same code draws it in the browser and on the server. */
export function Qr({ text, label, size = 168, id }: { text: string; label: string; size?: number; id?: string }) {
  const { size: n, data } = create(text, { errorCorrectionLevel: "M" }).modules;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (data[y * n + x]) d += `M${x + 2} ${y + 2}h1v1h-1z`;
  return <svg id={id} xmlns="http://www.w3.org/2000/svg" role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n + 4} ${n + 4}`} shapeRendering="crispEdges"><path fill="#fff" d={`M0 0h${n + 4}v${n + 4}H0z`} /><path fill="#000" d={d} /></svg>;
}

const ICONS = {
  call: "M6.6 3.5 9 3l2 4.6-2 1.6a12 12 0 0 0 5.8 5.8l1.6-2 4.6 2-.5 2.4c-.3 1.5-1.6 2.6-3.1 2.6C10.5 20 4 13.5 4 6.6c0-1.5 1.1-2.8 2.6-3.1z",
  chat: "M4 20l1.3-4A8 8 0 1 1 8.5 19z",
  mail: "M3.5 6h17v12h-17zM3.5 7l8.5 6 8.5-6",
  web: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM3.5 12h17M12 3.5c5 5.5 5 11.5 0 17M12 3.5c-5 5.5-5 11.5 0 17",
};
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={d} /></svg>;
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="stack-s"><h2>{title}</h2>{children}</section>;
const Fact = ({ k, children }: { k: string; children: ReactNode }) => (children ? <><dt>{k}</dt><dd>{children}</dd></> : null);
const bare = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
const ext = { target: "_blank", rel: "noreferrer noopener nofollow" };

/** The card itself. The public page and the editor's live preview both draw this, so they cannot differ. */
export function CardView({ card: c, slug, media, preview }: { card: CardData; slug: string; media: (id: string) => string; preview?: boolean }) {
  const b = c.business;
  const name = c.name || "Your name";
  const place = [c.city, c.region, c.country].filter(Boolean).join(", ");
  const quick = [
    c.phone && { label: "Call", "data-click": "call", href: telLink(c.phone), d: ICONS.call },
    c.whatsapp && { label: "WhatsApp", "data-click": "whatsapp", href: waLink(c.whatsapp), d: ICONS.chat, ...ext },
    c.email && { label: "Email", "data-click": "email", href: `mailto:${c.email}`, d: ICONS.mail },
    c.website && { label: "Website", "data-click": "website", href: c.website, d: ICONS.web, ...ext },
  ].filter((x) => x !== "");
  const social = SOCIAL_KEYS.map((k) => ({ k, url: socialUrl(k, c.socials[k]) })).filter((x) => x.url);
  const buttons = c.buttons.filter((x) => x.label);
  const products = c.products.filter((x) => x.name);
  const gst = c.gst.show && c.gst.number ? checkGstin(c.gst.number) : null;
  const p = c.pay;
  const payName = p.name || b.name || name;
  return (
    <article className="dcard">
      <header>
        {c.media === "video" && c.videoId ? <video src={media(c.videoId)} controls playsInline preload="metadata" aria-label={`Video of ${name}`} /> : c.media === "photo" && c.photoId ? <img className="face" src={media(c.photoId)} alt={name} width={112} height={112} /> : <span className="face" aria-hidden="true">{[...name][0]?.toUpperCase()}</span>}
        <div className="stack-s"><h1>{name}</h1>{c.title && <p>{c.title}</p>}{b.name && <p className="strong">{b.name}</p>}{place && <p className="small">{place}</p>}</div>
      </header>
      <div className="stack-l body">
        <div className="stack">
          <a className="btn primary" data-click="save" href={`/api/v1/public/profiles/${slug}/vcard`}>Save contact</a>
          {quick.length > 0 && <div className="quick">{quick.map(({ label, d, ...a }) => <a key={label} {...a}><Icon d={d} />{label}</a>)}</div>}
          {buttons.map((x, i) => <a key={i} className="btn" data-click={`button:${x.label}`} href={x.url || undefined} {...ext}>{x.label}</a>)}
        </div>
        {c.about && <Part title="About"><p className="pre">{c.about}</p></Part>}
        {products.length > 0 && <Part title="Products and services"><ul className="plain goods">{products.map((x, i) => <li key={i}>{x.imageId && <img src={media(x.imageId)} alt="" loading="lazy" />}<div className="stack-s"><h3>{x.name}</h3>{x.price && <p className="strong">{x.price}</p>}{x.detail && <p className="pre small">{x.detail}</p>}{x.url && <a className="small" data-click="product" href={x.url} {...ext}>See more</a>}</div></li>)}</ul></Part>}
        {(b.logoId || b.about || b.industry || b.phone || b.email || b.website || b.address || b.hours || gst?.ok) && (
          <Part title={b.name || "Business"}>
            {b.logoId && <img className="blogo" src={media(b.logoId)} alt={`${b.name || "Business"} logo`} />}
            {b.about && <p className="pre">{b.about}</p>}
            <dl className="facts" data-click="business">
              <Fact k="Field">{b.industry}</Fact>
              <Fact k="Phone">{b.phone && <a href={telLink(b.phone)}>{b.phone}</a>}</Fact>
              <Fact k="Email">{b.email && <a href={`mailto:${b.email}`}>{b.email}</a>}</Fact>
              <Fact k="Website">{b.website && <a href={b.website} {...ext}>{bare(b.website)}</a>}</Fact>
              <Fact k="Address">{b.address && <a className="pre" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.address)}`} {...ext}>{b.address}</a>}</Fact>
              <Fact k="Hours">{b.hours && <span className="pre">{b.hours}</span>}</Fact>
              {gst?.ok && <Fact k="GSTIN"><span className="mono">{c.gst.number.toUpperCase()}</span><br /><span className="small soft">{gst.state}</span></Fact>}
            </dl>
          </Part>
        )}
        {social.length > 0 && <Part title="Find me on"><div className="row">{social.map((x) => <a key={x.k} className="btn sm" data-click={x.k} href={x.url!} {...ext}>{SOCIALS[x.k].name}</a>)}</div></Part>}
        {(p.upi || p.account || p.link) && (
          <Part title="Payment">
            {p.upi && upiOk(p.upi) && <div className="pay"><Qr text={upiLink(p.upi, payName)} label={`UPI code to pay ${payName}`} /><div className="stack-s"><span className="small soft">Scan with any UPI app, or on this phone:</span><a className="btn sm" data-click="pay" href={upiLink(p.upi, payName)}>Pay with UPI</a><span className="mono">{p.upi}</span></div></div>}
            {p.account && <dl className="facts"><Fact k="Name">{payName}</Fact><Fact k="Bank">{p.bank}</Fact><Fact k="Account"><span className="mono">{p.account}</span></Fact><Fact k="IFSC">{p.ifsc && <span className="mono">{p.ifsc}</span>}</Fact></dl>}
            {p.link && <a className="btn" data-click="pay" href={p.link} {...ext}>Pay online</a>}
          </Part>
        )}
        {c.reviews.url && <Part title="Google reviews"><a className="btn" data-click="reviews" href={c.reviews.url} {...ext}>Read or write a review on Google</a></Part>}
        {c.inquiry.on && <Part title={c.inquiry.title || "Send an inquiry"}><InquiryForm key={preview ? "preview" : "live"} slug={slug} owner={name} email={c.inquiry.email} message={c.inquiry.message} /></Part>}
      </div>
    </article>
  );
}
