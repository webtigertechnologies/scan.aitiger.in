import { redirect } from "next/navigation";

/** Background jobs moved into Settings. Old links still work. */
export default function Page() {
  redirect("/settings/jobs");
}
