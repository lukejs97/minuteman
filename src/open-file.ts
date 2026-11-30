// Calendar files (.ics) opened with Minuteman on the desktop: double-clicked
// in Finder or Explorer, or a mail's attachment, with Minuteman their app
// (desktop.rs `open_args`). Each event in one opens in New event, filled in,
// to add to a calendar of yours; a file of many is for Google's Import.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ask } from "./details";
import { openFromFile, type Saved } from "./event-form";
import { readCalendarFile } from "./ics";

/** Said by the app when a file's been opened (desktop.rs FILE_OPENED). */
export const FILE_OPENED = "calendar-file-opened";

/** More than this many events: Google Calendar's Import, not one window each. */
const MOST_ONE_BY_ONE = 10;

const GOOGLE_IMPORT = "https://calendar.google.com/calendar/r/settings/export";

interface OpenedFile {
  name: string;
  text: string;
}

let busy = false;

/** Opens the files waiting (and any opened meanwhile), one event after another. */
export async function openCalendarFiles(onSaved: (saved: Saved) => void): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const files = await invoke<OpenedFile[]>("take_opened_files");
      if (files.length === 0) break;
      for (const file of files) await openFile(file, onSaved);
    }
  } finally {
    busy = false;
  }
}

async function openFile(file: OpenedFile, onSaved: (saved: Saved) => void): Promise<void> {
  const events = readCalendarFile(file.text);
  if (events.length === 0) {
    await ask(`No events in ${file.name}`, "Minuteman couldn't find an event in it to add.", [["ok", "OK", true]]);
    return;
  }
  if (events.length > MOST_ONE_BY_ONE) {
    const answer = await ask(
      `${file.name} has ${events.length} events`,
      "That's a lot to add one at a time. Google Calendar can import them all at once: Settings → Import & export → Import, then pick the file and a calendar.",
      [["import", "Open Google Calendar's Import", true]],
    );
    if (answer === "import") await openUrl(GOOGLE_IMPORT);
    return;
  }
  for (const [i, event] of events.entries()) {
    await openFromFile(event, onSaved, events.length > 1 ? `Event ${i + 1} of ${events.length} in ${file.name}.` : "");
  }
}
