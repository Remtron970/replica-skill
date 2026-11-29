/**
 * The notification center: what Life Tracker alerted about, kept on this device
 * (last 14 days, at most 150). Also remembers recent deliveries for the hourly
 * limit, and which detected items were already handled.
 */
import { useSyncExternalStore } from "react";
import type { Alert, AlertKind, Delivery } from "./engine";

export interface CenterItem extends Omit<Alert, "urgent"> {
  read: boolean;
  delivery: Delivery;
}

const KEYS = { items: "lt.notify.center", deliveries: "lt.notify.deliveries", seen: "lt.notify.seen", last: "lt.notify.lastCheck" };
const KEEP_MS = 14 * 86_400_000;
const listeners = new Set<() => void>();

function read<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full or blocked */
  }
}

let cache: CenterItem[] | null = null;
const items = () => (cache ??= read<CenterItem[]>(KEYS.items, []).filter((i) => i && typeof i.key === "string"));
function save(next: CenterItem[]) {
  const cut = Date.now() - KEEP_MS;
  cache = next.filter((i) => i.at > cut).sort((a, b) => b.at - a.at).slice(0, 150);
  write(KEYS.items, cache);
  listeners.forEach((l) => l());
}

export const center = {
  list: (): CenterItem[] => items(),
  has: (key: string) => items().some((i) => i.key === key),
  add(a: Alert, delivery: Delivery) {
    if (center.has(a.key)) return false;
    save([{ key: a.key, kind: a.kind, title: a.title, body: a.body, to: a.to, at: a.at, read: false, delivery }, ...items()]);
    if (delivery === "notify") {
      const d = read<{ at: number; kind: AlertKind }[]>(KEYS.deliveries, []).filter((x) => x.at > Date.now() - 6 * 3600_000);
      write(KEYS.deliveries, [...d, { at: Date.now(), kind: a.kind }]);
    }
    return true;
  },
  markRead(key?: string) {
    save(items().map((i) => (key === undefined || i.key === key ? { ...i, read: true } : i)));
  },
  clear() {
    save([]);
  },
  deliveries: () => read<{ at: number; kind: AlertKind }[]>(KEYS.deliveries, []),
  seen: () => new Set(read<string[]>(KEYS.seen, [])),
  markSeen(keys: string[]) {
    const s = [...new Set([...read<string[]>(KEYS.seen, []), ...keys.flatMap((k) => k.split("|"))])];
    write(KEYS.seen, s.slice(-600));
  },
  lastCheck: () => read<number | null>(KEYS.last, null),
  setLastCheck: (t: number) => write(KEYS.last, t),
  /** Forget everything in memory (after "Clear data on this device"). */
  reset() {
    cache = null;
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

if (typeof window !== "undefined") window.addEventListener("lt:device-cleared", () => center.reset());

export function useCenter() {
  const list = useSyncExternalStore(center.subscribe, center.list, center.list);
  return { items: list, unread: list.filter((i) => !i.read).length };
}
