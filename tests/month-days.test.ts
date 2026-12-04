// Monthly repeats on several weekdays ("the second and fourth Thursday"):
// read from a sentence, worded back, and the first day they fall on.
// Run (the parser's imports need bundling):
//   npx esbuild tests/month-days.test.ts --bundle --platform=node --format=esm --outfile=/tmp/month-days.test.mjs \
//     && TZ=America/New_York node --test /tmp/month-days.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeMonthDays, findMonthDays, nextMonthDay, readByDay } from "../src/month-days";
import { parseEvent } from "../src/quick-parse";
import { describeRecurrence } from "../src/recurrence";

const days = (text: string) => findMonthDays(text)?.days.map((d) => `${d.n}${d.day}`).join(",") ?? null;

test("phrases for days of the month", () => {
  assert.equal(days("Committee of Safety every 2nd and 4th Thursday"), "2TH,4TH");
  assert.equal(days("Sons of Liberty 3rd Thu and 4th Wed of the month"), "3TH,4WE");
  assert.equal(days("drill each first, third & fifth Saturday"), "1SA,3SA,5SA");
  assert.equal(days("Muster monthly on the last Friday"), "-1FR");
  assert.equal(days("Muster every month on the 1st Monday"), "1MO");
  assert.equal(days("Tavern meeting on the second Tuesday of every month"), "2TU");
  assert.equal(days("Correspondence 2nd + 4th thurs. each month"), "2TH,4TH");
  assert.equal(days("every 2nd thursday and the 4th wednesday"), "2TH,4WE");
  // A one-off, not a repeat.
  assert.equal(days("Ride on the 2nd Thursday"), null);
  assert.equal(days("every Thursday"), null);
});

test("as BYDAY, and in words", () => {
  assert.deepEqual(readByDay("2TH,4TH"), [
    { n: 2, day: "TH" },
    { n: 4, day: "TH" },
  ]);
  assert.equal(readByDay("TH"), null);
  assert.equal(readByDay("MO,TU"), null);
  assert.equal(describeMonthDays(readByDay("4TH,2TH")!), "second and fourth Thursday");
  assert.equal(describeMonthDays(readByDay("3TH,4WE")!), "third Thursday and fourth Wednesday");
  assert.equal(describeMonthDays(readByDay("-1FR,1FR")!), "first and last Friday");
  const start = new Date(2026, 11, 10);
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=2TH,4TH"], start), "Monthly on the second and fourth Thursday");
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=3TH,4WE;COUNT=6"], start), "Monthly on the third Thursday and fourth Wednesday, 6 times");
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=2TH"], start), "Monthly on the second Thursday");
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=-1FR"], start), "Monthly on the last Friday");
});

test("the first day it falls on", () => {
  // Fri, Dec 4, 2026: the second Thursday is Dec 10; the fourth, Dec 24.
  const from = new Date(2026, 11, 4, 19, 0);
  assert.deepEqual(nextMonthDay(from, readByDay("2TH,4TH")!), new Date(2026, 11, 10, 19, 0));
  assert.deepEqual(nextMonthDay(new Date(2026, 11, 11), readByDay("2TH,4TH")!), new Date(2026, 11, 24));
  // After the fourth Thursday: January's second.
  assert.deepEqual(nextMonthDay(new Date(2026, 11, 25), readByDay("2TH,4TH")!), new Date(2027, 0, 14));
  // The last Friday of December 2026 is the 25th.
  assert.deepEqual(nextMonthDay(from, readByDay("-1FR")!), new Date(2026, 11, 25, 19, 0));
  // The fifth Saturday: not every month has one (January 2027 has the 30th).
  assert.deepEqual(nextMonthDay(new Date(2027, 0, 1), readByDay("5SA")!), new Date(2027, 0, 30));
});

test("in the sentence box: the repeat, the title, and a start on the first day", () => {
  const now = new Date(2026, 11, 4, 9, 0); // Fri, Dec 4, 2026
  const club = parseEvent("Committee of Safety every 2nd and 4th Thursday at 7pm", now)!;
  assert.equal(club.title, "Committee of Safety");
  assert.equal(club.repeat, null);
  assert.equal(club.rule, "RRULE:FREQ=MONTHLY;BYDAY=2TH,4TH");
  assert.equal(club.dated, true);
  assert.equal(club.allDay, false);
  assert.deepEqual(club.start, new Date(2026, 11, 10, 19, 0));
  assert.deepEqual(club.end, new Date(2026, 11, 10, 20, 0));

  const both = parseEvent("Sons of Liberty 3rd Thu and 4th Wed of the month 6-8pm at Green Dragon Tavern", now)!;
  assert.equal(both.title, "Sons of Liberty");
  assert.equal(both.location, "Green Dragon Tavern");
  assert.equal(both.rule, "RRULE:FREQ=MONTHLY;BYDAY=3TH,4WE");
  // The third Thursday of December 2026 is the 17th; the fourth Wednesday, the 23rd.
  assert.deepEqual(both.start, new Date(2026, 11, 17, 18, 0));
  assert.deepEqual(both.end, new Date(2026, 11, 17, 20, 0));

  const allDay = parseEvent("Muster monthly on the last Friday", now)!;
  assert.equal(allDay.title, "Muster");
  assert.equal(allDay.allDay, true);
  assert.deepEqual(allDay.start, new Date(2026, 11, 25));
  assert.deepEqual(allDay.end, new Date(2026, 11, 26));

  // From a date given: the first one on or after it.
  const later = parseEvent("Drill every 1st Monday starting Jan 10 at 8am", now)!;
  assert.deepEqual(later.start, new Date(2027, 1, 1, 8, 0));

  // The presets are as they were.
  const weekly = parseEvent("Ride every Thursday at 9pm", now)!;
  assert.equal(weekly.repeat, "weekly");
  assert.equal(weekly.rule, null);
  assert.equal(parseEvent("Ride monthly", now)!.repeat, "monthly");
});

test("every Sunday except some of them", () => {
  assert.equal(days("Divine service every Sunday except the 5th"), "1SU,2SU,3SU,4SU");
  assert.equal(days("Divine service every Sun but not the first and third"), "2SU,4SU,5SU");
  assert.equal(days("Divine service all Sundays other than the 5th one"), "1SU,2SU,3SU,4SU");
  assert.equal(days("Divine service every sunday except 5th sundays of the month"), "1SU,2SU,3SU,4SU");
  // Not a fixed set of Sundays.
  assert.equal(days("Divine service every Sunday except the last"), null);

  const start = new Date(2026, 11, 6);
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=1SU,2SU,3SU,4SU"], start), "Every Sunday except the fifth");
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=2SU,4SU,5SU"], start), "Every Sunday except the first and third");
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=2SU,4SU"], start), "Monthly on the second and fourth Sunday");
  assert.equal(describeRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=2SU,3SU,4SU;COUNT=9"], start), "Every Sunday except the first and fifth, 9 times");

  const now = new Date(2026, 11, 4, 9, 0); // Fri, Dec 4, 2026
  const service = parseEvent("Divine service every Sunday except the 5th at 10am at Old North Church", now)!;
  assert.equal(service.title, "Divine service");
  assert.equal(service.location, "Old North Church");
  assert.equal(service.rule, "RRULE:FREQ=MONTHLY;BYDAY=1SU,2SU,3SU,4SU");
  assert.deepEqual(service.start, new Date(2026, 11, 6, 10, 0));
  // Not the 5th Sunday (Nov 29, 2026): from the 28th, the next is Dec 6.
  const later = parseEvent("Divine service every Sunday except the 5th at 10am", new Date(2026, 10, 28, 9, 0))!;
  assert.deepEqual(later.start, new Date(2026, 11, 6, 10, 0));
});
