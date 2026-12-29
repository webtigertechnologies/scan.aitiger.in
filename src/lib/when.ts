import * as chrono from "chrono-node";
import { DateTime } from "luxon";

export type ParsedReminder = {
  title: string;
  /** Null when the text has no date at all. */
  dueAt: Date | null;
  /** Why a person should confirm. Empty means the time was stated clearly. */
  unclear: string[];
  /** Readings to choose from, most likely first. */
  options: Date[];
};

const LEAD_IN = /^\s*(?:please\s+|can you\s+)?(?:remind me|set (?:a )?reminder|create (?:a )?(?:task|follow[- ]?up)|add (?:a )?(?:task|follow[- ]?up)|follow[- ]?up|task|reminder)\b[\s:,-]*(?:to\b|about\b|for\b|that\b)?\s*/i;

/** Reads "remind me to call Priya next Tuesday at 3" in the person's own time zone. */
export function parseReminder(text: string, zone: string, now = new Date()): ParsedReminder {
  const here = DateTime.fromJSDate(now, { zone });
  // The parser reads "day after tomorrow" as "tomorrow", so spell it out first.
  text = text.replace(/\b(?:the\s+)?day after tomorrow\b/i, "in 2 days");
  const parser = here.zoneName?.startsWith("America/") ? chrono.en.casual : chrono.en.GB;
  const hit = parser.parse(text, { instant: now, timezone: here.offset }, { forwardDate: true })[0];
  const tidy = (s: string) => s.replace(LEAD_IN, "").replace(/\s+(?:on|at|by|for|in)?\s*$/i, "").replace(/\s{2,}/g, " ").replace(/^[\s,.:-]+|[\s,.:-]+$/g, "");
  if (!hit) return { title: tidy(text), dueAt: null, unclear: [], options: [] };

  const s = hit.start;
  const relative = /\b(?:in|after)\s+(?:an?|\d+|\w+)\s+(?:min|hour|hr)/i.test(hit.text);
  const hasTime = s.isCertain("hour") || relative;
  const part = /\b(morning|noon|afternoon|evening|tonight|midnight)\b/i.exec(text)?.[1]?.toLowerCase();
  const guess = part ? { morning: 9, noon: 12, afternoon: 15, evening: 18, tonight: 20, midnight: 0 }[part]! : 9;
  let at = DateTime.fromObject({ year: s.get("year")!, month: s.get("month")!, day: s.get("day")!, hour: hasTime ? s.get("hour")! : guess, minute: hasTime ? (s.get("minute") ?? 0) : 0 }, { zone });
  const unclear: string[] = [];
  let options = [at];

  const hour = s.get("hour") ?? 0;
  if (!hasTime) unclear.push(part ? `"${part}" was read as ${at.toFormat("h:mm a")}` : "no time was given");
  else if (!relative && !s.isCertain("meridiem") && hour >= 1 && hour <= 11 && !/\b\d{2}:\d{2}\b/.test(hit.text)) {
    // "At 3" at work almost always means the afternoon, and "at 9" the morning.
    if (part === "afternoon" || part === "evening" || part === "tonight") at = at.plus({ hours: 12 });
    else if (part !== "morning") {
      unclear.push("morning or afternoon was not stated");
      const [am, pm] = [at, at.plus({ hours: 12 })];
      options = hour < 8 ? [pm, am] : [am, pm];
      at = options[0]!;
    }
    if (part) options = [at];
  }
  const nextDay = /\bnext\s+(mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b/i.exec(text);
  if (nextDay) {
    // "Next Tuesday" can mean the coming one or the one after it.
    const other = at.minus({ weeks: 1 });
    if (other > here) {
      unclear.push('"next" can mean this week or the week after');
      options = [...options, other];
    }
  }
  const slash = /\b(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?\b/.exec(hit.text);
  if (slash && Number(slash[1]) <= 12 && Number(slash[2]) <= 12 && slash[1] !== slash[2]) unclear.push("the day and month could be swapped");
  if (at <= here) {
    unclear.push("that time has already passed");
    options = options.filter((o) => o > here);
    if (!options.length) options = [at.plus({ days: 1 })];
    at = options[0]!;
  }
  return { title: tidy(text.slice(0, hit.index) + " " + text.slice(hit.index + hit.text.length)), dueAt: at.toJSDate(), unclear, options: options.map((o) => o.toJSDate()) };
}

export const formatWhen = (d: Date, zone: string, locale = "en-IN") =>
  new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d);

export const validZone = (z: string) => DateTime.local().setZone(z).isValid;
/** A date-time input holds wall-clock time, which means nothing without the person's zone. */
export function fromLocalInput(v: string, zone: string): Date | null {
  const d = DateTime.fromISO(v, { zone });
  return d.isValid ? d.toJSDate() : null;
}
export const toLocalInput = (d: Date, zone: string) => DateTime.fromJSDate(d, { zone }).toFormat("yyyy-MM-dd'T'HH:mm");
export const ago = (days: number) => new Date(Date.now() - days * 86400_000);
export const dayStart = (zone: string, offset = 0) => DateTime.now().setZone(zone).startOf("day").plus({ days: offset }).toJSDate();
