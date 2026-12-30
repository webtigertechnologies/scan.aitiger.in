import { redirect } from "next/navigation";

/** Importing moved into Settings. Old links still work. */
export default function Page() {
  redirect("/settings/import");
}
