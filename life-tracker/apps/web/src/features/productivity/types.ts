import type { SyncRecord } from "../../lib/store/collection";
import type { Priority } from "../assignments/types";

export interface Task extends SyncRecord {
  title: string;
  notes: string | null;
  dueOn: string | null; // YYYY-MM-DD
  priority: Priority;
  doneAt: string | null;
  goalId: string | null;
}

export interface Habit extends SyncRecord {
  name: string;
  /** Days it's planned, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Times per day that count as done. */
  target: number;
  color: string | null;
  archived: boolean;
  sort: number;
}

export interface HabitLog extends SyncRecord {
  habitId: string;
  day: string;
  count: number;
}

export interface Milestone {
  id: string;
  title: string;
  done: boolean;
  doneAt?: string | null;
}

export interface Goal extends SyncRecord {
  title: string;
  kind: "number" | "milestones";
  target: number | null;
  unit: string | null;
  deadline: string | null;
  milestones: Milestone[];
  archived: boolean;
}

export interface GoalEntry extends SyncRecord {
  goalId: string;
  day: string;
  amount: number;
  note: string | null;
}
