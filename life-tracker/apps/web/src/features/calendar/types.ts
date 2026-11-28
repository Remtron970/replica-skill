import type { SyncRecord } from "../../lib/store/collection";

export type Repeat = "none" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly";

export interface CalendarEvent extends SyncRecord {
  title: string;
  /** ISO. All-day events use UTC midnight of their date (start) and of the day after the last day (end). */
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  location: string | null;
  notes: string | null;
  calendarName: string | null;
  url: string | null;
  repeat: Repeat;
  /** Last date (YYYY-MM-DD, inclusive) a repeating event happens; null = forever. */
  repeatUntil: string | null;
  reminderMinutes: number | null;
}

export const REPEAT_LABEL: Record<Repeat, string> = {
  none: "Doesn't repeat",
  daily: "Every day",
  weekdays: "Every weekday (Mon–Fri)",
  weekly: "Every week",
  monthly: "Every month",
  yearly: "Every year",
};
