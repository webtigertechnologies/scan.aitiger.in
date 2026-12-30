import { redirect } from "next/navigation";
import { adminPath } from "@/server/env";

/** The page moved into Settings. */
export default function Page() {
  redirect(adminPath("/settings/sign-in"));
}
