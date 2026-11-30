// src/ics.ts: reading the events in a calendar file.
// Run: TZ=America/New_York node --experimental-strip-types --test tests/ics.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { itemFromFile, readCalendarFile } from "../src/ics.ts";

const file = (...lines: string[]) => lines.join("\r\n");

test("a Google invite: UTC times, a weekly repeat, an alert, guests, escapes and a folded line", () => {
  const [event, ...rest] = readCalendarFile(
    file(
      "BEGIN:VCALENDAR",
      "METHOD:REQUEST",
      "BEGIN:VEVENT",
      "DTSTART:20260419T020000Z",
      "DTEND:20260419T030000Z",
      "RRULE:FREQ=WEEKLY;BYDAY=SA",
      "SUMMARY:Watch the Old North Church",
      "LOCATION:193 Salem St\\, Boston\\, MA",
      "DESCRIPTION:One if by land\\, two if by sea.\\nLook to the steeple.",
      " Bring a lantern.",
      'ATTENDEE;CN="Revere, Paul";RSVP=TRUE:mailto:paul.revere@example.com',
      "ATTENDEE;CN=William Dawes:mailto:william.dawes@example.com",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT30M",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ),
  );
  assert.equal(rest.length, 0);
  assert.equal(event.title, "Watch the Old North Church");
  assert.equal(event.start, "2026-04-19T02:00:00.000Z");
  assert.equal(event.end, "2026-04-19T03:00:00.000Z");
  assert.equal(event.allDay, false);
  assert.equal(event.location, "193 Salem St, Boston, MA");
  assert.equal(event.notes, "One if by land, two if by sea.\nLook to the steeple.Bring a lantern.");
  assert.deepEqual(event.rules, ["RRULE:FREQ=WEEKLY;BYDAY=SA"]);
  assert.deepEqual(event.reminders, [30]);
  assert.equal(event.guests, 2);
  assert.equal(event.cancelled, false);
});

test("an Outlook invite: a Windows time zone name, and a Teams link added to the notes", () => {
  const [event] = readCalendarFile(
    file(
      "BEGIN:VCALENDAR",
      "BEGIN:VTIMEZONE",
      "TZID:Eastern Standard Time",
      "BEGIN:STANDARD",
      "DTSTART:16010101T020000",
      "TZOFFSETFROM:-0400",
      "TZOFFSETTO:-0500",
      "END:STANDARD",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "SUMMARY:Muster on Lexington Green",
      "DTSTART;TZID=Eastern Standard Time:20260418T220000",
      "DTEND;TZID=Eastern Standard Time:20260418T233000",
      "X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.example.com/l/meetup/lexington",
      "END:VEVENT",
      "END:VCALENDAR",
    ),
  );
  // 10 PM in Boston in April (EDT, -4) is 2 AM UTC the next day.
  assert.equal(event.start, "2026-04-19T02:00:00.000Z");
  assert.equal(event.end, "2026-04-19T03:30:00.000Z");
  assert.equal(event.notes, "https://teams.example.com/l/meetup/lexington");
  assert.deepEqual(event.reminders, []);
});

test("IANA zones, including around a clock change, and a length given as a duration", () => {
  const [london, boston] = readCalendarFile(
    file(
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "SUMMARY:Parliament debates the Stamp Act",
      "DTSTART;TZID=Europe/London:20260115T140000",
      "DURATION:PT2H30M",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "SUMMARY:Sons of Liberty meet",
      "DTSTART;TZID=/citadel.example/America/New_York:20260308T030000",
      "DURATION:PT1H",
      "END:VEVENT",
      "END:VCALENDAR",
    ),
  );
  assert.equal(london.start, "2026-01-15T14:00:00.000Z");
  assert.equal(london.end, "2026-01-15T16:30:00.000Z");
  // The clocks went forward at 2 AM that day: 3 AM is EDT (-4).
  assert.equal(boston.start, "2026-03-08T07:00:00.000Z");
  assert.equal(boston.end, "2026-03-08T08:00:00.000Z");
});

test("all-day events: with an end, without one, and several days long", () => {
  const events = readCalendarFile(
    file(
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "SUMMARY:Independence Day",
      "DTSTART;VALUE=DATE:20260704",
      "DTEND;VALUE=DATE:20260705",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "SUMMARY:Evacuation Day",
      "DTSTART;VALUE=DATE:20260317",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "SUMMARY:Second Continental Congress",
      "DTSTART;VALUE=DATE:20260510",
      "DTEND;VALUE=DATE:20260513",
      "END:VEVENT",
      "END:VCALENDAR",
    ),
  );
  assert.deepEqual(
    events.map((e) => [e.title, e.start, e.end, e.allDay]),
    [
      ["Independence Day", "2026-07-04", "2026-07-05", true],
      ["Evacuation Day", "2026-03-17", "2026-03-18", true],
      ["Second Continental Congress", "2026-05-10", "2026-05-13", true],
    ],
  );
});

test("a time with no zone is that clock time here", () => {
  const [event] = readCalendarFile(
    file("BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Ride to Concord", "DTSTART:20260419T010000", "END:VEVENT", "END:VCALENDAR"),
  );
  assert.equal(new Date(event.start).getHours(), 1);
  // No end: it ends as it starts.
  assert.equal(event.end, event.start);
});

test("a cancellation is noted; a file without events has none", () => {
  const [event] = readCalendarFile(
    file(
      "BEGIN:VCALENDAR",
      "METHOD:CANCEL",
      "BEGIN:VEVENT",
      "SUMMARY:Tea party",
      "DTSTART:20261216T230000Z",
      "STATUS:CANCELLED",
      "END:VEVENT",
      "END:VCALENDAR",
    ),
  );
  assert.equal(event.cancelled, true);
  assert.deepEqual(readCalendarFile(file("BEGIN:VCALENDAR", "BEGIN:VTODO", "SUMMARY:Write to Abigail", "END:VTODO", "END:VCALENDAR")), []);
  assert.deepEqual(readCalendarFile("not a calendar file"), []);
});

test("as an item for the New event window: no guests, no calendar yet", () => {
  const [event] = readCalendarFile(
    file(
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "SUMMARY:Midnight ride",
      "DTSTART:20260419T040000Z",
      "DTEND:20260419T060000Z",
      "ATTENDEE:mailto:paul.revere@example.com",
      "END:VEVENT",
      "END:VCALENDAR",
    ),
  );
  const item = itemFromFile(event);
  assert.equal(item.kind, "event");
  assert.equal(item.title, "Midnight ride");
  assert.deepEqual(item.attendees, []);
  assert.equal(item.account, null);
  assert.equal(item.recurring, false);
});
