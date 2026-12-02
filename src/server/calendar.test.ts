// Pinned to a zone that differs from both UTC and the standup's New York zone, so a parser that
// reads a TZID time as floating, or a rule that reads UTC days instead of local ones, fails.
process.env.TZ = "America/Chicago";

import { expect, test } from "bun:test";
import { calendarConfig, fetchIcs, todaysEvents } from "./calendar";
import { FIXTURE_ICS } from "./calendar.fixture";

function localTimes(day: Date) {
  return todaysEvents(FIXTURE_ICS, day).map((e) => {
    const start = new Date(e.start);
    return [e.title, e.allDay ? "all day" : `${start.getHours()}:${String(start.getMinutes()).padStart(2, "0")}`];
  });
}

test("today's events come in time order, all-day first, with recurrences expanded in their own zones", () => {
  expect(localTimes(new Date(2026, 11, 2, 12, 0))).toEqual([
    ["All day today", "all day"],
    ["Standup", "8:30"],
    ["Weekly UTC", "11:00"],
    ["Late call", "23:30"],
  ]);
});

test("an EXDATE removes that day's instance and a RECURRENCE-ID moves it", () => {
  expect(localTimes(new Date(2026, 10, 30, 12, 0)).map(([title]) => title)).not.toContain("Standup");
  expect(localTimes(new Date(2026, 11, 4, 12, 0)).filter(([title]) => title?.startsWith("Standup"))).toEqual([
    ["Standup (moved)", "10:00"],
  ]);
});

test("text that isn't a calendar throws", () => {
  expect(() => todaysEvents("<html>Sign in</html>", new Date())).toThrow();
});

test("a missing or blank ICS_URL is not configured", () => {
  expect(calendarConfig({}).url).toBeUndefined();
  expect(calendarConfig({ ICS_URL: "  " }).url).toBeUndefined();
  expect(calendarConfig({ ICS_URL: " https://cal.test/a.ics " }).url).toBe("https://cal.test/a.ics");
});

// A local server stands in for the calendar host; no outside service is called.
test("fetchIcs reports an HTTP error without the link", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("no", { status: 404 }) });
  try {
    const url = `http://127.0.0.1:${server.port}/private-secret/basic.ics`;
    const error = await fetchIcs(url).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(error).toBe("Calendar link answered HTTP 404");
    expect(error).not.toContain("private-secret");
  } finally {
    server.stop(true);
  }
});

test("fetchIcs times out", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise<Response>(() => {}) });
  try {
    await expect(fetchIcs(`http://127.0.0.1:${server.port}/basic.ics`, 50)).rejects.toThrow("Calendar link timed out");
  } finally {
    server.stop(true);
  }
});
