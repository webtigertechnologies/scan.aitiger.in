import Link from "next/link";
import { ContactsTable, type Row } from "@/components/contacts";
import { Empty, Head, Pager, qs, type Search, words } from "@/components/ui";
import { pageCtx, pageNo, search } from "@/server/page";
import { nameMap, teamOptions } from "@/server/services/accounts";
import { ask } from "@/server/services/ask";
import { filterOptions, listContacts, mobileIn, phonesIn } from "@/server/services/contacts";
import { contactFilters, LEAD } from "@/server/services/schemas";

export const metadata = { title: "Contacts" };
export default async function Page({ searchParams }: PageProps<"/contacts">) {
  const [c, raw] = [await pageCtx(), await search(searchParams)];
  const s: Search = Object.fromEntries(Object.entries(raw).filter(([, v]) => v));
  const p = { page: pageNo(s), pageSize: 25 };
  const answer = s.ask ? await ask(c.orgId, s.ask.slice(0, 300), p) : null;
  const f = answer ? answer.filters : contactFilters.parse(s);
  const [{ rows, total }, o, team, names] = [answer ?? (await listContacts(c.orgId, f, p)), await filterOptions(c.orgId), await teamOptions(c.orgId), await nameMap(c.orgId)];
  const list: Row[] = rows.map((r) => ({ id: r.id, name: r.name, company: r.company, title: r.title, mobile: mobileIn(r.methods)?.value ?? null, phone: phonesIn(r.methods).map((m) => m.value).join(", ") || null, email: r.methods.find((m) => m.kind === "EMAIL")?.value ?? null, city: r.addresses[0]?.city ?? null, event: r.event, status: r.leadStatus, owner: r.ownerId ? (names.get(r.ownerId) ?? null) : null, tags: r.tags.map((t) => t.tag.name), added: c.day(r.createdAt) }));
  const pick = (name: keyof typeof f, label: string, items: string[]) => <label className="f">{label}<select name={name} defaultValue={f[name] ?? ""}><option value="">Any</option>{items.map((i) => <option key={i}>{i}</option>)}</select></label>;
  const filtered = Object.keys(f).some((k) => k !== "sort" && k !== "archived") || Boolean(s.ask);
  return (
    <>
      <Head title={f.archived === "1" ? "Archived contacts" : "Contacts"} sub={`${total} ${total === 1 ? "person" : "people"}`}>
        {c.can("MEMBER") && <><a className="btn" href={`/api/v1/contacts/export${qs(f as Search, {})}`} download>Export CSV</a><Link className="btn" href="/contacts/import">Import</Link><Link className="btn primary" href="/contacts/new">Add a contact</Link></>}
      </Head>
      {answer && (
        <p className="note">
          {answer.understood.length ? <>Showing matches for “{s.ask}”. Read as: {answer.understood.join(" · ")}. <Link href={`/contacts${qs(f as Search, {})}`}>Change these filters</Link></> : <>Nothing to search for in “{s.ask}”. Try a name, company, tag, city or event.</>}
        </p>
      )}
      <form className="card row end" key={JSON.stringify(f)}>
        <label className="f grow" style={{ minWidth: 180 }}>Search<input name="q" type="search" defaultValue={f.q} placeholder="Name, company, phone, note" /></label>
        <label className="f">Status<select name="status" defaultValue={f.status ?? ""}><option value="">Any</option>{LEAD.map((l) => <option key={l} value={l}>{words(l)}</option>)}</select></label>
        {pick("tag", "Tag", o.tags)}{pick("event", "Met at", o.events)}{pick("city", "City", o.cities)}{pick("industry", "Industry", o.industries)}
        <label className="f">Owner<select name="owner" defaultValue={f.owner ?? ""}><option value="">Anyone</option><option value="none">Nobody</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="f">Sort by<select name="sort" defaultValue={f.sort ?? "recent"}><option value="recent">Newest</option><option value="updated">Last changed</option><option value="name">Name</option><option value="company">Company</option></select></label>
        <label className="f">Show<select name="archived" defaultValue={f.archived ?? "0"}><option value="0">Active</option><option value="1">Archived</option></select></label>
        <button className="btn">Apply</button>
        {filtered && <Link className="btn bare" href="/contacts">Clear</Link>}
      </form>
      {list.length ? <ContactsTable rows={list} team={team} canEdit={c.can("MEMBER")} canManage={c.can("MANAGER")} archived={f.archived === "1"} /> : (
        <div className="card"><Empty action={!filtered && c.can("MEMBER") ? <Link className="btn primary" href="/scans">Scan a card</Link> : undefined}>{filtered ? "No contacts match. Try fewer filters." : "No contacts here yet. Scan a card, import a CSV file or add one by hand."}</Empty></div>
      )}
      <Pager page={p.page} pages={Math.ceil(total / 25)} total={total} search={s} />
    </>
  );
}
