import { teamOptions } from "./accounts";
export { filterOptions, listContacts } from "./contacts";

/** Only an explicit "assigned to Ravi" counts, so contacts who share a teammate's name can still be found. */
export async function teamMatches(orgId: string, text: string) {
  const m = /\b(?:assigned to|owned by)\s+([\p{L}]+)/iu.exec(text);
  if (!m) return null;
  const user = (await teamOptions(orgId)).find((u) => u.name.toLowerCase().split(/\s+/).includes(m[1]!.toLowerCase()));
  return user ? { ...user, pattern: m[0] } : null;
}
