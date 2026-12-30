import { redirect } from "next/navigation";

/** Integrations moved into Settings. Old links and bookmarks still work. */
export default function Page() {
  redirect("/settings");
}
