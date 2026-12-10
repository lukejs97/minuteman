import type { AgendaItem } from "../api";

export type ViewName = "day" | "days" | "week" | "month" | "year" | "agenda";

/** Everything a view needs to draw itself. */
export interface ViewContext {
  items: AgendaItem[];
  /** First day shown (local midnight). */
  from: Date;
  /** Day after the last day shown. */
  to: Date;
  /** The date the user navigated to; views center on it. */
  anchor: Date;
  now: Date;
  /** True when re-drawing the same range (e.g. auto-refresh): keep the scroll position. */
  preserveScroll: boolean;
  /** A time to scroll into view instead, e.g. a just-added event's start. */
  reveal?: Date;
  goTo(view: ViewName, date: Date): void;
  /** Completes a task, or un-completes it. */
  toggleTask(item: AgendaItem): void;
  /** Shows an item's details. */
  openItem(item: AgendaItem): void;
  /** Moves or resizes an event, or reschedules a task (see `AgendaItem.editable`). */
  moveItem(item: AgendaItem, start: Date, end: Date): void;
  /**
   * Week view: the days slid sideways and `first` is now the first one shown.
   * `settled` once they've stopped moving.
   */
  slid?(first: Date, settled: boolean): void;
  /**
   * Opens New event (or task) at `start`: a time in day and week views, or
   * a whole day (`allDay`). From double-clicking or right-clicking an empty spot.
   */
  create?(start: Date, allDay: boolean, mode: "event" | "task"): void;
  /** Leave out a task's list (Todoist project): the menu bar window, kept short. */
  hideTaskLists?: boolean;
}
