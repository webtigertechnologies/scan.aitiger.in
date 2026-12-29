import { fold } from "@/lib/normalize";
import { filterOptions, listContacts, teamMatches } from "./ask-deps";
import type { ContactFilters } from "./schemas";

const STATUS: [RegExp, ContactFilters["status"]][] = [[/\bhot\b/i, "HOT"], [/\bwarm\b/i, "WARM"], [/\bcold\b/i, "COLD"], [/\bnew leads?\b/i, "NEW"], [/\b(won|customers?|closed)\b/i, "WON"], [/\blost\b/i, "LOST"]];
const FILLER = /\b(who|whom|did|do|does|i|we|me|my|our|the|a|an|show|find|list|get|all|any|people|person|persons|contacts?|leads?|met|meet|meeting|from|in|at|of|with|for|and|that|are|is|was|were|which|what|where|have|has|had|to|about|working|works?|based|living|tagged|tags?|assigned|owned|by|please|someone|everyone|anyone|on|status)\b/gi;

/**
 * Answers a plain-language question by matching it against this workspace's own
 * tags, events, cities, industries and teammates. What is left becomes a text
 * search. It can only return stored contacts, and it shows how it read the question.
 */
export async function ask(orgId: string, question: string, page: { page: number; pageSize: number }) {
  const o = await filterOptions(orgId);
  const f: ContactFilters = {};
  const understood: string[] = [];
  let rest = ` ${question.replace(/[?!.,"']/g, " ")} `;
  const take = (options: string[], label: string, key: "event" | "city" | "industry" | "tag") => {
    const hit = [...options].sort((a, b) => b.length - a.length).find((v) => fold(v).length > 1 && new RegExp(`(?<![\\p{L}\\p{N}])#?${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[-\s]+/g, "[-\\s]+")}(?![\\p{L}\\p{N}])`, "iu").exec(rest));
    if (!hit) return;
    f[key] = hit;
    understood.push(`${label}: ${hit}`);
    rest = rest.replace(new RegExp(`#?${hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[-\s]+/g, "[-\\s]+")}`, "iu"), " ");
  };
  take(o.events, "Event", "event");
  take(o.cities, "City", "city");
  take(o.industries, "Industry", "industry");
  take(o.tags, "Tag", "tag");
  for (const [re, s] of STATUS) {
    if (!f.status && re.test(rest)) {
      f.status = s;
      understood.push(`Lead status: ${s!.toLowerCase()}`);
      rest = rest.replace(re, " ");
    }
  }
  const owner = await teamMatches(orgId, rest);
  if (owner) {
    f.owner = owner.id;
    understood.push(`Owner: ${owner.name}`);
    rest = rest.replace(owner.pattern, " ");
  }
  const words = rest.replace(FILLER, " ").replace(/\s+/g, " ").trim();
  if (words) {
    f.q = words;
    understood.push(`Text: ${words}`);
  }
  const { rows, total } = understood.length ? await listContacts(orgId, f, page) : { rows: [], total: 0 };
  return { filters: f, understood, rows, total };
}
