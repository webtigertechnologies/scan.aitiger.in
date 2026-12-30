import { FrameEditor } from "@/components/selfie";
import { pageCtx } from "@/server/page";
import { SubPage } from "@/components/settings";
import { prefsOf } from "@/server/services/prefs";

export const metadata = { title: "Selfie frame" };
export default async function Page() {
  const c = await pageCtx();
  const { frame } = await prefsOf(c.orgId, c.userId);
  return <SubPage wide title="Selfie frame" sub="After you save a card, press Take a selfie on the contact. This frame goes around it."><FrameEditor start={{ ...frame, line1: frame.line1 || c.user.name, line2: frame.line2 }} /></SubPage>;
}
