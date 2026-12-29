"use client";
export default function Failed({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="empty" style={{ paddingTop: 90 }}><h1>This page could not be loaded</h1><p>Nothing you saved was lost. Try again, or tell the server&apos;s administrator{error.digest ? ` this code: ${error.digest}` : ""}.</p><button type="button" className="btn primary" onClick={reset}>Try again</button></main>;
}
