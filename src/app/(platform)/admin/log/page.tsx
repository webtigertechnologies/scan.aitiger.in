import { AdminLog } from "@/components/platform";
import { Card, Head, Pager } from "@/components/ui";
import { adminCtx, pageNo, search } from "@/server/page";
import { listLog } from "@/server/services/platform";

export const metadata = { title: "Admin log" };
export default async function Page({ searchParams }: PageProps<"/admin/log">) {
  const [c, s] = [await adminCtx(), await search(searchParams)];
  const page = pageNo(s);
  const { rows, total } = await listLog({}, { page, pageSize: 25 });
  return (
    <>
      <Head title="Admin log" sub="Everything server administrators changed. It stays even after a workspace is deleted." />
      <Card flush><AdminLog rows={rows} when={c.when} /></Card>
      <Pager page={page} pages={Math.ceil(total / 25)} total={total} search={s} />
    </>
  );
}
