// Calendar files (.ics, iCalendar): the events in one, read to be added in
// the New event window (event-form.ts `openFromFile`). Opened from Finder
// or Explorer, or a mail's attachment, with Minuteman (desktop.rs).
//
// Reads what a person would want carried over: the title, when (all day,
// in UTC, in a time zone, or floating), how long, the place, the notes, a
// link, a repeat, and alerts. Guests aren't (adding them would email them
// from you); they're counted, so the window can say so.
import type { AgendaItem } from "./api";

export interface FileEvent {
  title: string;
  /** "YYYY-MM-DD" when all day, else an ISO timestamp. */
  start: string;
  /** All day: the day after the last day. */
  end: string;
  allDay: boolean;
  /** No time zone in the file: the same clock time wherever you are. */
  floating: boolean;
  location: string | null;
  notes: string;
  /** "RRULE:…" lines, as Google takes them. */
  rules: string[];
  /** Alerts, in minutes before the start. */
  reminders: number[];
  /** People invited in the file (not added). */
  guests: number;
  /** The file says it's called off. */
  cancelled: boolean;
}

interface Line {
  name: string;
  params: Record<string, string>;
  value: string;
}

/** Lines, unfolded (a line continues on the next when that starts with a space or tab). */
function lines(text: string): Line[] {
  const out: Line[] = [];
  for (const raw of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    if (!raw.trim()) continue;
    // The value starts after the first ":" outside quotes (a parameter can hold one).
    let quoted = false;
    let colon = -1;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '"') quoted = !quoted;
      else if (raw[i] === ":" && !quoted) {
        colon = i;
        break;
      }
    }
    if (colon < 0) continue;
    const [name, ...rest] = raw.slice(0, colon).split(";");
    const params: Record<string, string> = {};
    for (const p of rest) {
      const eq = p.indexOf("=");
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
    }
    out.push({ name: name.toUpperCase(), params, value: raw.slice(colon + 1) });
  }
  return out;
}

const unescape = (value: string) =>
  value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

// Outlook names its zones the Windows way; the usual ones, as IANA names.
const WINDOWS_ZONES: Record<string, string> = {
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles",
  "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Atlantic Standard Time": "America/Halifax",
  "Newfoundland Standard Time": "America/St_Johns",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "Singapore Standard Time": "Asia/Singapore",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "New Zealand Standard Time": "Pacific/Auckland",
  "UTC": "UTC",
  "Coordinated Universal Time": "UTC",
};

/** An IANA zone for a file's TZID, if it can be made one. */
function zoneFor(tzid: string): string | null {
  const candidates = [tzid, WINDOWS_ZONES[tzid], /([A-Za-z_]+\/[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)?)$/.exec(tzid)?.[1]];
  for (const zone of candidates) {
    if (!zone) continue;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
      return zone;
    } catch {
      // Not a zone this browser knows.
    }
  }
  return null;
}

/** The instant a clock time in `zone` is. */
function inZone(y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): Date {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const offset = (t: number) => {
    const p = Object.fromEntries(format.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  // Twice: the offset at the guess can differ from the one at the answer (around a clock change).
  let t = wall - offset(wall);
  t = wall - offset(t);
  return new Date(t);
}

const pad = (n: number) => String(n).padStart(2, "0");

interface When {
  /** "YYYY-MM-DD" for a date. */
  day: string | null;
  at: Date | null;
  floating: boolean;
}

function when(line: Line): When | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(line.value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (m[4] === undefined || line.params.VALUE === "DATE") return { day: `${m[1]}-${m[2]}-${m[3]}`, at: null, floating: false };
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
  if (m[7]) return { day: null, at: new Date(Date.UTC(y, mo - 1, d, h, mi, s)), floating: false };
  const zone = line.params.TZID ? zoneFor(line.params.TZID) : null;
  if (zone) return { day: null, at: inZone(y, mo, d, h, mi, s, zone), floating: false };
  // No zone (or one not known): that clock time here.
  return { day: null, at: new Date(y, mo - 1, d, h, mi, s), floating: !line.params.TZID };
}

/** An ISO 8601 duration ("PT1H30M", "P1D", "-PT15M") in minutes. */
function minutes(duration: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration.trim());
  if (!m) return null;
  const total = Number(m[2] ?? 0) * 7 * 1440 + Number(m[3] ?? 0) * 1440 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0) + Math.round(Number(m[6] ?? 0) / 60);
  return m[1] === "-" ? -total : total;
}

const dayString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function addDaysTo(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return dayString(new Date(y, m - 1, d + days));
}

/** The events in a calendar file, in its order. Empty if there are none (or it isn't one). */
export function readCalendarFile(text: string): FileEvent[] {
  const events: FileEvent[] = [];
  let method = "";
  let current: Line[] | null = null;
  // Inside an event's alert (or anything else nested in it).
  let nested: string[] = [];
  let alarm: Line[] = [];
  const alarms: Line[][] = [];

  for (const line of lines(text)) {
    if (line.name === "METHOD" && !current) method = line.value.trim().toUpperCase();
    if (line.name === "BEGIN") {
      const what = line.value.trim().toUpperCase();
      if (what === "VEVENT" && !current) {
        current = [];
        alarms.length = 0;
      } else if (current) {
        nested.push(what);
        if (what === "VALARM") alarm = [];
      }
      continue;
    }
    if (line.name === "END") {
      const what = line.value.trim().toUpperCase();
      if (current && nested.length) {
        if (nested.pop() === "VALARM") alarms.push(alarm);
      } else if (what === "VEVENT" && current) {
        const event = toEvent(current, alarms, method);
        if (event) events.push(event);
        current = null;
        nested = [];
      }
      continue;
    }
    if (!current) continue;
    if (nested.length) {
      if (nested[nested.length - 1] === "VALARM") alarm.push(line);
    } else current.push(line);
  }
  return events;
}

function toEvent(props: Line[], alarms: Line[][], method: string): FileEvent | null {
  const get = (name: string) => props.find((p) => p.name === name);
  const text = (name: string) => {
    const line = get(name);
    return line ? unescape(line.value).trim() : "";
  };
  const startLine = get("DTSTART");
  const start = startLine && when(startLine);
  if (!start) return null;

  let startValue: string;
  let endValue: string;
  const endLine = get("DTEND");
  const end = endLine && when(endLine);
  const length = get("DURATION") ? minutes(get("DURATION")!.value) : null;
  if (start.day) {
    startValue = start.day;
    if (end?.day && end.day > start.day) endValue = end.day;
    else if (length && length >= 1440) endValue = addDaysTo(start.day, Math.round(length / 1440));
    else endValue = addDaysTo(start.day, 1);
  } else {
    const at = start.at!;
    startValue = at.toISOString();
    let until = end?.at ?? (length !== null ? new Date(at.getTime() + length * 60_000) : at);
    if (until < at) until = at;
    endValue = until.toISOString();
  }

  // Notes: the file's, then a link it has (a meeting's, say) if not in them already.
  let notes = text("DESCRIPTION");
  const links = [
    text("X-GOOGLE-CONFERENCE"),
    text("X-MICROSOFT-SKYPETEAMSMEETINGURL"),
    text("URL"),
  ].filter((link, i, all) => link && all.indexOf(link) === i && !notes.includes(link));
  if (links.length) notes = [notes, ...links].filter(Boolean).join("\n\n");

  const reminders = alarms
    .map((a) => {
      const trigger = a.find((l) => l.name === "TRIGGER");
      if (!trigger || trigger.params.VALUE === "DATE-TIME" || trigger.params.RELATED === "END") return null;
      const m = minutes(trigger.value);
      return m !== null && m <= 0 ? -m : null;
    })
    .filter((m): m is number => m !== null);

  return {
    title: text("SUMMARY") || "Untitled event",
    start: startValue,
    end: endValue,
    allDay: Boolean(start.day),
    floating: start.floating,
    location: text("LOCATION") || null,
    notes,
    rules: props.filter((p) => p.name === "RRULE").map((p) => `RRULE:${p.value.trim()}`),
    reminders: [...new Set(reminders)].sort((a, b) => a - b),
    guests: props.filter((p) => p.name === "ATTENDEE").length,
    cancelled: method === "CANCEL" || text("STATUS").toUpperCase() === "CANCELLED",
  };
}

/** `event` as an item for the New event window to start from (not yet in any calendar). */
export function itemFromFile(event: FileEvent): AgendaItem {
  return {
    id: "file",
    source: "google",
    kind: "event",
    title: event.title,
    start: event.start,
    end: event.end,
    allDay: event.allDay,
    location: event.location,
    color: null,
    listName: "",
    url: null,
    completed: false,
    overdue: false,
    priority: null,
    account: null,
    listId: null,
    sourceId: null,
    seriesId: null,
    editable: true,
    recurring: false,
    description: event.notes || null,
    attendees: [],
    conferenceUrl: null,
    reminders: event.reminders,
  };
}
