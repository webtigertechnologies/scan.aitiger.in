import Link from "next/link";
export default function NotFound() {
  return <main className="empty" style={{ paddingTop: 90 }}><h1>Page not found</h1><p>It may have been removed, or it belongs to another workspace.</p><Link className="btn" href="/">Go to Today</Link></main>;
}
