import { LegalLinks } from "@/components/legal";
import { Logo } from "@/components/ui";

export default function Gate({ children }: { children: React.ReactNode }) {
  return (
    <div className="gate">
      <div className="pitch">
        <span className="logo" style={{ padding: 0 }}><Logo />{process.env.APP_NAME || "AITIGER"}</span>
        <div className="stack-l">
          <h1>Meet people. Keep the thread.</h1>
          <p style={{ maxWidth: "44ch" }}>Send a card photo on WhatsApp or upload it here. Check the details, add what you talked about, and decide when to follow up.</p>
          <div className="extra" aria-hidden="true">
            <div className="demo-card">
              <strong style={{ font: "700 1.2rem var(--head)" }}>Priya Sharma</strong>
              <span>Head of Partnerships</span>
              <span className="soft">Example Foods, Pune</span>
            </div>
            <p className="demo-next">Wants the distributor price list. Call Friday at 4 pm.</p>
          </div>
        </div>
        <span className="extra small">Your contacts stay in your workspace.</span>
      </div>
      <main className="pane"><div>{children}<nav className="legal-links" aria-label="Legal"><LegalLinks /></nav></div></main>
    </div>
  );
}
