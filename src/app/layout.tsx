import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "./globals.css";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";
const name = process.env.APP_NAME || "Cardloop";
export const metadata: Metadata = { title: { default: name, template: `%s · ${name}` }, description: "Capture contacts from business cards, keep the context and finish every follow-up.", robots: { index: false } };

export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
