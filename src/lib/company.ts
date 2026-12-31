/** Who runs the app, as printed on the public privacy, terms and data deletion pages. An empty value shows as "to be added". */
export const COMPANY = {
  /** Registered name with its form, such as "Example Pvt Ltd". */
  name: "Webtiger Technologies Private Limited",
  address: "B-8, Sector 2, Noida 201301, Uttar Pradesh, India",
  /** Public address for privacy questions and deletion requests. Someone has to read it. */
  email: "info@aitiger.in",
  /** The city whose courts apply. */
  court: "Gautam Buddha Nagar (Noida), Uttar Pradesh",
};
/** Change this whenever the wording of one of the three pages changes. */
export const LEGAL_UPDATED = "31 December 2026";
export const LEGAL_PAGES = [
  { href: "/privacy", label: "Privacy policy" },
  { href: "/terms", label: "Terms of service" },
  { href: "/data-deletion", label: "Delete your data" },
] as const;
