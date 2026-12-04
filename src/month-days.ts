// Days of the month by weekday: "the second Thursday", "the last Friday",
// and several at once ("the second and fourth Thursday", "the third Thursday
// and fourth Wednesday"). As Google keeps them in a monthly repeat: BYDAY=2TH,4TH.

/** One day a month: `n` 1 to 5 (the first to fifth), or -1 (the last), and the weekday ("TH"). */
export interface MonthDay {
  n: number;
  day: string;
}

export const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_NAMES: Record<string, string> = {
  SU: "Sunday",
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
};
const ORDINALS: Record<number, string> = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", [-1]: "last" };

/** "2TH,4TH" as days; null unless every one is an nth weekday. */
export function readByDay(byDay: string): MonthDay[] | null {
  const items = byDay.toUpperCase().split(",").filter(Boolean);
  const days = items.map((item) => /^([+-]?\d)(SU|MO|TU|WE|TH|FR|SA)$/.exec(item));
  if (!days.length || days.some((m) => !m || !(Number(m[1]) in ORDINALS))) return null;
  return days.map((m) => ({ n: Number(m![1]), day: m![2] }));
}

/** As BYDAY: "2TH,4TH" (each once). */
export const byDay = (days: MonthDay[]): string => [...new Set(days.map((d) => `${d.n}${d.day}`))].join(",");

/** The day `date` is, counted as `n`: the 1st to 5th of its weekday, and whether it's the last. */
export function isMonthDay(date: Date, { n, day }: MonthDay): boolean {
  if (WEEKDAY_CODES[date.getDay()] !== day) return false;
  if (n === -1) return date.getDate() + 7 > new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return Math.ceil(date.getDate() / 7) === n;
}

/** The first day on or after `from` that's one of `days` (at `from`'s time of day). */
export function nextMonthDay(from: Date, days: MonthDay[]): Date {
  for (let i = 0; i < 400; i++) {
    const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, from.getHours(), from.getMinutes());
    if (days.some((d) => isMonthDay(date, d))) return date;
  }
  return from;
}

/**
 * "Every Sunday except the fifth": one weekday, on all but one or two of its
 * first to fifth. Null for anything else.
 */
export function describeExcept(days: MonthDay[]): string | null {
  const weekday = days[0]?.day;
  if (!weekday || days.some((d) => d.day !== weekday || d.n === -1)) return null;
  const on = new Set(days.map((d) => d.n));
  const off = [1, 2, 3, 4, 5].filter((n) => !on.has(n));
  if (off.length === 0) return `Every ${DAY_NAMES[weekday]}`;
  if (off.length > 2) return null;
  return `Every ${DAY_NAMES[weekday]} except the ${list(off.map((n) => ORDINALS[n]))}`;
}

/** "second and fourth Thursday", "third Thursday and fourth Wednesday", "last Friday". */
export function describeMonthDays(days: MonthDay[]): string {
  const byWeekday = new Map<string, number[]>();
  for (const { n, day } of days) {
    const ns = byWeekday.get(day) ?? [];
    if (!ns.includes(n)) ns.push(n);
    byWeekday.set(day, ns);
  }
  const order = (n: number) => (n === -1 ? 6 : n);
  const groups = [...byWeekday].map(([day, ns]) => `${list(ns.sort((a, b) => order(a) - order(b)).map((n) => ORDINALS[n]))} ${DAY_NAMES[day]}`);
  return list(groups);
}

function list(words: string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// ---------- In a sentence ----------

const ORD = "(?:first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)";
const DAY =
  "(?:mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:s|nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)\\.?";
const JOIN = "\\s*(?:,\\s*(?:and\\s+)?|\\band\\b|&|\\+)\\s*";
const ITEM = `${ORD}(?:${JOIN}${ORD})*\\s+${DAY}`;
const LIST = `${ITEM}(?:${JOIN}(?:the\\s+)?${ITEM})*`;
const MONTH = "(?:\\s+(?:of\\s+)?(?:the|each|every)\\s+month|\\s+monthly)";
/**
 * "every 2nd and 4th Thursday", "each 3rd Thu and 4th Wed", "monthly on the
 * last Friday", "every month on the 1st Monday", "the 2nd Tuesday of every
 * month", "2nd & 4th thurs of the month". A one-off ("the 2nd Thursday")
 * isn't one: it needs "every", "each", "monthly" or "of the month".
 */
const IN_SENTENCE = new RegExp(
  `\\b(?:(?:every|each)\\s+(?:month\\s+on\\s+)?|monthly\\s+on\\s+)(?:the\\s+)?(${LIST})${MONTH}?\\b|\\b(?:on\\s+)?(?:the\\s+)?(${LIST})${MONTH}\\b`,
  "i",
);

/**
 * "every Sunday except the 5th", "each Sun but not the first and third",
 * "all Sundays other than the 5th one", "every Sunday except 5th Sundays".
 * Not "except the last": that's no fixed set of Sundays.
 */
const EXCEPT = new RegExp(
  `\\b(?:every|each|all)\\s+(${DAY})\\s+(?:except|but(?:\\s+not)?|other\\s+than|excluding|apart\\s+from)\\s+(?:for\\s+)?(?:the\\s+)?(${ORD}(?:${JOIN}(?:the\\s+)?${ORD})*)(?:\\s+(?:ones?|${DAY}))?(?:\\s+(?:of\\s+)?(?:the|each|every)\\s+month)?(?![\\w-])`,
  "i",
);

const ORD_VALUE: Record<string, number> = { fi: 1, "1s": 1, se: 2, "2n": 2, th: 3, "3r": 3, fo: 4, "4t": 4, "5t": 5, la: -1 };
const ordValue = (ord: string) => {
  // "fifth" and "first" both start "fi".
  const key = ord.toLowerCase();
  return key === "fifth" ? 5 : ORD_VALUE[key.slice(0, 2)];
};

/** The monthly days named in `text` ("every 2nd and 4th Thursday"), and where. */
export function findMonthDays(text: string): { days: MonthDay[]; index: number; length: number } | null {
  const except = EXCEPT.exec(text);
  if (except) {
    const off = (except[2].match(new RegExp(ORD, "gi")) ?? []).map(ordValue);
    const code = except[1].slice(0, 2).toUpperCase();
    const days = [1, 2, 3, 4, 5].filter((n) => !off.includes(n)).map((n) => ({ n, day: code }));
    // "Except the last" can't be said this way; left for the title, to be seen.
    if (off.includes(-1) || !days.length) return null;
    return { days, index: except.index, length: except[0].length };
  }
  const found = IN_SENTENCE.exec(text);
  if (!found) return null;
  const listed = found[1] ?? found[2];
  const days: MonthDay[] = [];
  for (const item of listed.match(new RegExp(ITEM, "gi")) ?? []) {
    const day = new RegExp(`${DAY}$`, "i").exec(item)!;
    const code = day[0].slice(0, 2).toUpperCase();
    for (const ord of item.slice(0, day.index).match(new RegExp(ORD, "gi")) ?? []) days.push({ n: ordValue(ord), day: code });
  }
  return days.length ? { days, index: found.index, length: found[0].length } : null;
}
