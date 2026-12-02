import type { Database } from "bun:sqlite";
import ical, { type VEvent } from "node-ical";
import { SOURCES, readSourceCache, writeSourceCache } from "./db";

// The calendar source: the one module that knows ICS. It fetches the owner's secret ICS link,
// caches the raw text, and works out today's events from the cache on every read.

/** The environment variable that holds the calendar's secret ICS link. */
export const ICS_URL_VAR = "ICS_URL";

export type CalendarEvent = { title: string; start: string; allDay: boolean };

export type CalendarView =
  | { status: "not_configured"; variable: string }
  // `error` is set when the latest refresh failed and these events come from the cache.
  | { status: "loaded"; events: CalendarEvent[]; fetchedAt: string; error: string | null }
  // Configured, nothing cached. `error` is null before the first refresh and set after a failed one.
  | { status: "none"; error: string | null };

/** The calendar client. It throws an Error whose message is safe to show (it never holds the link). */
export type FetchIcs = (url: string) => Promise<string>;

export type CalendarConfig = { url: string | undefined; fetchIcs: FetchIcs; now: () => Date };

/** The real calendar client: one GET, timing out after `timeoutMs`. */
export async function fetchIcs(url: string, timeoutMs = 5000): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    // Never pass the underlying message on: fetch errors can include the URL, which is a secret.
    if ((e as Error).name === "TimeoutError") throw new Error("Calendar link timed out");
    throw new Error("Couldn't reach the calendar link");
  }
  if (!res.ok) throw new Error(`Calendar link answered HTTP ${res.status}`);
  try {
    return await res.text();
  } catch (e) {
    if ((e as Error).name === "TimeoutError") throw new Error("Calendar link timed out");
    throw new Error("Couldn't reach the calendar link");
  }
}

/** The calendar settings from the environment. The only place the link is read; blank counts as unset. */
export function calendarConfig(env: Record<string, string | undefined> = process.env): CalendarConfig {
  return { url: env[ICS_URL_VAR]?.trim() || undefined, fetchIcs, now: () => new Date() };
}

/**
 * The events that fall on `now`'s local day, in the server's time zone: all-day events first,
 * then by start time, then by title. Recurrences, EXDATEs and moved instances are expanded by
 * node-ical. An event that started before today and runs into it counts. Throws if the text isn't a calendar.
 */
export function todaysEvents(ics: string, now: Date): CalendarEvent[] {
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfNextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const to = new Date(startOfNextDay.getTime() - 1); // node-ical's `to` is inclusive

  const components = Object.values(ical.sync.parseICS(ics));
  // node-ical reads any text (an HTML login page, say) as an empty calendar, so insist on a real one.
  if (!components.some((c) => c?.type === "VCALENDAR")) throw new Error("Not a calendar");
  const events: CalendarEvent[] = [];
  for (const component of components) {
    if (component?.type !== "VEVENT") continue;
    for (const { start, end, isFullDay, summary } of ical.expandRecurringEvent(component as VEvent, {
      from: startOfDay,
      to,
      expandOngoing: true, // also instances that began earlier and run into today, however long
    })) {
      // node-ical counts an event that ends exactly at midnight as ongoing; it isn't, so the overlap is
      // decided here. `start >= startOfDay` keeps zero-length events that start today.
      if (!(start < startOfNextDay && (end > startOfDay || start >= startOfDay))) continue;
      const title = typeof summary === "string" ? summary : summary?.val;
      events.push({ title: title || "(no title)", start: start.toISOString(), allDay: isFullDay });
    }
  }
  return events.sort(
    (a, b) =>
      Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title),
  );
}

/** What the widget shows right now, from the cache alone. `error` is the latest refresh's failure, if any. */
export function calendarView(db: Database, config: CalendarConfig, error: string | null = null): CalendarView {
  if (!config.url) return { status: "not_configured", variable: ICS_URL_VAR };
  const cached = readSourceCache(db, SOURCES.calendar);
  if (!cached) return { status: "none", error };
  try {
    return { status: "loaded", events: todaysEvents(cached.body, config.now()), fetchedAt: cached.fetchedAt, error };
  } catch {
    return { status: "none", error: "Couldn't read the cached calendar" };
  }
}

/**
 * Fetches the link, caches the text once it parses, and answers with the fresh view. When the
 * fetch or the parse fails, answers with the cached view and the error. Never throws.
 */
export async function refreshCalendar(db: Database, config: CalendarConfig): Promise<CalendarView> {
  if (!config.url) return calendarView(db, config);
  const now = config.now();
  let text: string;
  let events: CalendarEvent[];
  try {
    text = await config.fetchIcs(config.url);
  } catch (e) {
    return calendarView(db, config, (e as Error).message);
  }
  try {
    events = todaysEvents(text, now); // a body that doesn't parse never replaces a good cache
  } catch {
    return calendarView(db, config, "The calendar link didn't return a calendar");
  }
  try {
    writeSourceCache(db, SOURCES.calendar, text, now);
  } catch (e) {
    console.error("Couldn't cache the calendar", (e as Error).message);
  }
  return { status: "loaded", events, fetchedAt: now.toISOString(), error: null };
}
