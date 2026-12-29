import QRCode from "qrcode";
import { ActionForm, Copy } from "@/components/client";
import { Card, Check, Field, Head } from "@/components/ui";
import { normalizeTag } from "@/lib/normalize";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { moduleCtx } from "@/server/page";

export const metadata = { title: "Digital profile" };
export default async function Page() {
  const c = await moduleCtx("profile");
  const p = await db.digitalProfile.findUnique({ where: { organisationId_userId: { organisationId: c.orgId, userId: c.userId } } });
  const url = p ? `${env().APP_URL}/p/${p.slug}` : "";
  const qr = p?.published ? await QRCode.toString(url, { type: "svg", margin: 1 }) : "";
  return (
    <>
      <Head title="Digital profile" sub="Everything on this form is public once you publish it." />
      <div className="cols">
        <div className="card"><ActionForm to="profile" method="PUT" done="Saved.">
          <div className="fields">
            <Field label="Page address" hint={`${env().APP_URL}/p/…`}><input name="slug" required defaultValue={p?.slug ?? normalizeTag(c.user.name)} /></Field>
            <Field label="Headline"><input name="headline" maxLength={150} defaultValue={p?.headline ?? ""} /></Field>
            <Field label="Phone"><input name="phone" defaultValue={p?.phone ?? ""} /></Field><Field label="Email"><input name="email" type="email" defaultValue={p?.email ?? ""} /></Field>
            <Field label="Website"><input name="website" type="url" defaultValue={p?.website ?? ""} /></Field><Field label="Video link"><input name="videoUrl" type="url" defaultValue={p?.videoUrl ?? ""} /></Field>
          </div>
          <Field label="About"><textarea name="bio" maxLength={2000} defaultValue={p?.bio ?? ""} /></Field>
          <Field label="Services" hint="One per line."><textarea name="services" defaultValue={p?.services.join("\n")} /></Field>
          <Field label="Links" hint="One per line, as: Label | https://address"><textarea name="links" defaultValue={((p?.links ?? []) as { label: string; url: string }[]).map((l) => `${l.label} | ${l.url}`).join("\n")} /></Field>
          <Check name="published" on={p?.published}>Publish this page</Check>
        </ActionForm></div>
        <Card title="Share">{p?.published ? <><img alt="QR code for your profile" src={`data:image/svg+xml;base64,${Buffer.from(qr).toString("base64")}`} style={{ width: 200 }} /><a href={url} target="_blank">{url}</a><Copy text={url} label="Copy link" /><p className="soft">Opened {p.views} {p.views === 1 ? "time" : "times"}. Visitors are counted but not identified.</p></> : <p className="soft">Publish the page to get a link and a QR code.</p>}</Card>
      </div>
    </>
  );
}
