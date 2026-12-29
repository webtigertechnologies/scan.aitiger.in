import { describe, expect, it } from "vitest";
import { formatWhen, fromLocalInput, parseReminder, toLocalInput } from "@/lib/when";

const ZONE = "Asia/Kolkata";
const now = new Date("2027-01-06T04:30:00Z"); // Wednesday, 10:00 in Kolkata
const read = (t: string, z = ZONE) => {
  const r = parseReminder(t, z, now);
  return { title: r.title, at: r.dueAt ? toLocalInput(r.dueAt, z) : null, unclear: r.unclear.length, options: r.options.length };
};
describe("reminder sentences", () => {
  it.each([
    ["Remind me to call Priya on Friday at 4 pm", "call Priya", "2027-01-08T16:00", 0],
    ["remind me tomorrow at 11:30 am to send the quote", "send the quote", "2027-01-07T11:30", 0],
    ["Send samples in 2 hours", "Send samples", "2027-01-06T12:00", 0],
    ["call Ravi day after tomorrow at 9 am", "call Ravi", "2027-01-08T09:00", 0],
    ["follow up with Mei on 15 January at 17:45", "with Mei", "2027-01-15T17:45", 0],
    ["ring the bank tomorrow evening", "ring the bank", "2027-01-07T18:00", 1],
  ])("%s", (t, title, at, unclear) => expect(read(t)).toMatchObject({ title, at, unclear }));
  it("offers both readings of an hour without am or pm", () => {
    expect(read("call Priya on Friday at 3")).toMatchObject({ at: "2027-01-08T15:00", unclear: 1, options: 2 });
    expect(read("call Priya on Friday at 9")).toMatchObject({ at: "2027-01-08T09:00", unclear: 1, options: 2 });
  });
  it("asks when a day and month can be swapped", () => expect(read("pay the deposit on 03/04 at 2 pm")).toMatchObject({ at: "2027-04-03T14:00", unclear: 1 }));
  it("does not invent a date", () => expect(read("Send the brochure")).toEqual({ title: "Send the brochure", at: null, unclear: 0, options: 0 }));
  it("reads the time in the person's own zone", () => {
    expect(parseReminder("call at 4 pm tomorrow", "Asia/Kolkata", now).dueAt!.toISOString()).toBe("2027-01-07T10:30:00.000Z");
    expect(parseReminder("call at 4 pm tomorrow", "Europe/Berlin", now).dueAt!.toISOString()).toBe("2027-01-07T15:00:00.000Z");
  });
  it("keeps wall-clock time across a clock change", () => {
    const d = parseReminder("call on 30 March at 9 am", "Europe/Berlin", new Date("2027-03-20T08:00:00Z")).dueAt!;
    expect(d.toISOString()).toBe("2027-03-30T07:00:00.000Z");
  });
});
it("turns date inputs into the right moment and back", () => {
  const d = fromLocalInput("2027-01-08T16:00", ZONE)!;
  expect(d.toISOString()).toBe("2027-01-08T10:30:00.000Z");
  expect(toLocalInput(d, ZONE)).toBe("2027-01-08T16:00");
  expect(formatWhen(d, ZONE)).toContain("4:00");
  expect(fromLocalInput("nonsense", ZONE)).toBeNull();
});
