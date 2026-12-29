/** Optional modules. Each is off until an administrator turns it on. */
export const MODULES = {
  meetings: { name: "Meeting notes", detail: "Store recordings or transcripts with consent, then turn decisions into tasks. Transcription and summaries need an AI service.", href: "/meetings" },
  nearby: { name: "Nearby contacts", detail: "Find your own contacts around a city. Needs a map service.", href: "/nearby" },
  profile: { name: "Digital profile", detail: "A public page with your details, a QR code and a view count.", href: "/profile" },
  events: { name: "Event directory", detail: "Public trade events listed by the server's administrators.", href: "/events" },
  referrals: { name: "Referrals", detail: "Invite links with a reward ledger that a person reviews.", href: "/referrals" },
} as const;
export type ModuleKey = keyof typeof MODULES;
