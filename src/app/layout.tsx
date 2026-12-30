import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "./globals.css";
import type { Metadata } from "next";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";
const name = process.env.APP_NAME || "AITIGER";
export const metadata: Metadata = { title: { default: name, template: `%s · ${name}` }, description: "Capture contacts from business cards, keep the context and finish every follow-up.", robots: { index: false } };

export default async function Root({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get("theme")?.value;
  return (
    <html lang="en" data-theme={theme === "light" || theme === "dark" ? theme : undefined} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
