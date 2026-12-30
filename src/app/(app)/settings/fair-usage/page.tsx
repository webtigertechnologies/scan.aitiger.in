import { Card } from "@/components/ui";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { usageSummary } from "@/server/services/usage";

export const metadata = { title: "Fair use" };
export default async function Page() {
  const c = await pageCtx();
  const u = await usageSummary(c.orgId);
  const scans = u.items.find((i) => i.label.startsWith("Card scans"))!;
  return (
    <SubPage title="Fair use" sub="Your plan, what is used this month, and what counts.">
      <Card title={u.plan}>
        <dl className="facts" style={{ gridTemplateColumns: "1fr auto" }}>{u.items.map((i) => <div key={i.label} style={{ display: "contents" }}><dt>{i.label}</dt><dd className="num">{i.used}{i.max !== null ? ` of ${i.max}` : ""}</dd></div>)}</dl>
        <p className="small soft">Monthly counts start again on the 1st. {scans.max === null ? "This workspace has no monthly limit on scans." : "When the limit is reached, new scans stop until the next month. Nothing already saved is lost."}</p>
      </Card>
      <Card title="What counts as a scan"><ul style={{ margin: 0, paddingLeft: 20 }}><li>One card is one scan, with or without its back side.</li><li>Cards sent on WhatsApp count the same as uploads.</li></ul></Card>
      <Card title="What does not count"><ul style={{ margin: 0, paddingLeft: 20 }}><li>Adding the back side later, or reading the same card again.</li><li>A photo you already scanned, while Stop duplicates is on.</li><li>Importing from Excel or CSV, and contacts typed by hand.</li><li>People who write to you through your digital card.</li></ul></Card>
      <Card title="Limits that apply to everyone"><ul style={{ margin: 0, paddingLeft: 20 }}><li>Up to 60 card uploads a minute for each person.</li><li>Photos up to 10 MB, documents up to 20 MB, recordings up to 25 MB.</li><li>Up to 2,000 rows in one import.</li></ul><p className="small soft">Meta bills WhatsApp messages to you directly. Online payment is turned off on this server.</p></Card>
    </SubPage>
  );
}
