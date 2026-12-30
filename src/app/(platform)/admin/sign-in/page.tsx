import { redirect } from "next/navigation";

/** The page moved into Settings. */
export default function Page() {
  redirect("/admin/settings/sign-in");
}
