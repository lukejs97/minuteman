// src/quick-parse.ts: a time with no day goes on the day in view.
// Run (chrono-node needs bundling):
//   npx esbuild tests/quick-parse.test.ts --bundle --platform=node --format=esm --outfile=/tmp/quick-parse.test.mjs \
//     && TZ=America/New_York node --test /tmp/quick-parse.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEvent, parseTask } from "../src/quick-parse";

const now = new Date(2026, 11, 16, 15, 0); // Wed, Dec 16, 2026, 3 PM
const yesterday = new Date(2026, 11, 15);
const nextWeek = new Date(2026, 11, 21);

test("a time with no day goes on the day in view", () => {
  const lunch = parseEvent("Lunch with Sam Adams 1pm", now, { day: yesterday })!;
  assert.deepEqual(lunch.start, new Date(2026, 11, 15, 13, 0));
  assert.deepEqual(lunch.end, new Date(2026, 11, 15, 14, 0));
  // "at 6" is the evening, on that day.
  const supper = parseEvent("Supper at 6", now, { day: nextWeek })!;
  assert.deepEqual(supper.start, new Date(2026, 11, 21, 18, 0));
  // Past midnight: the end is on the next day still.
  const watch = parseEvent("Watch on Boston Neck 10pm-1am", now, { day: nextWeek })!;
  assert.deepEqual(watch.start, new Date(2026, 11, 21, 22, 0));
  assert.deepEqual(watch.end, new Date(2026, 11, 22, 1, 0));
});

test("a day named in the sentence wins", () => {
  assert.deepEqual(parseEvent("Ride tomorrow 1pm", now, { day: nextWeek })!.start, new Date(2026, 11, 17, 13, 0));
  assert.deepEqual(parseEvent("Ride Friday 1pm", now, { day: nextWeek })!.start, new Date(2026, 11, 18, 13, 0));
  assert.deepEqual(parseEvent("Ride Dec 20 1pm", now, { day: nextWeek })!.start, new Date(2026, 11, 20, 13, 0));
  assert.deepEqual(parseEvent("Ride today 1pm", now, { day: nextWeek })!.start, new Date(2026, 11, 16, 13, 0));
});

test("with today in view, as before: a time already past is tomorrow's", () => {
  assert.deepEqual(parseEvent("Muster 9am", now, { day: new Date(2026, 11, 16) })!.start, new Date(2026, 11, 17, 9, 0));
  assert.deepEqual(parseEvent("Muster 9am", now)!.start, new Date(2026, 11, 17, 9, 0));
});

test("tasks too", () => {
  const task = parseTask("Write to Abigail 5pm p2", now, { day: nextWeek })!;
  assert.deepEqual(task.due?.start, new Date(2026, 11, 21, 17, 0));
  assert.equal(task.due?.allDay, false);
  assert.equal(parseTask("Write to Abigail", now, { day: nextWeek })!.due, null);
});
