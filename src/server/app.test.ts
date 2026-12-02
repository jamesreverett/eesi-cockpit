// The calendar tests read "today" in a zone that differs from UTC; see calendar.test.ts.
process.env.TZ = "America/Chicago";

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp } from "./app";
import type { CalendarConfig, CalendarView, FetchIcs } from "./calendar";
import { FIXTURE_ICS } from "./calendar.fixture";
import { EVENT_TYPES, openDb, type Task } from "./db";

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-test-"));
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

test("health answers ok", async () => {
  const res = await createApp(db).request("/health");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});

test("POST /api/opens records an open", async () => {
  const res = await createApp(db).request("/api/opens", { method: "POST" });
  expect(res.status).toBe(204);
  expect(db.query("SELECT type FROM events").all()).toEqual([{ type: EVENT_TYPES.opened }]);
});

async function tasks(): Promise<Task[]> {
  const res = await createApp(db).request("/api/tasks");
  expect(res.status).toBe(200);
  return ((await res.json()) as { tasks: Task[] }).tasks;
}

function addTask(body: string) {
  return createApp(db).request("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body });
}

function complete(id: number | string) {
  return createApp(db).request(`/api/tasks/${id}/complete`, { method: "POST" });
}

test("adding a task trims its text, puts it at the bottom, and answers with the whole list", async () => {
  const first = await addTask(JSON.stringify({ text: "  write plan  " }));
  expect(first.status).toBe(201);
  const [task] = ((await first.json()) as { tasks: Task[] }).tasks;
  expect(task).toMatchObject({ text: "write plan", done: false, position: 0, completedAt: null });
  expect(typeof task?.createdAt).toBe("string");

  expect((await addTask(JSON.stringify({ text: "review PR" }))).status).toBe(201);
  expect((await tasks()).map((t) => [t.text, t.position])).toEqual([
    ["write plan", 0],
    ["review PR", 1],
  ]);
});

test("a task with no text is refused with a 400 and nothing is added", async () => {
  for (const body of [JSON.stringify({ text: "   " }), JSON.stringify({}), JSON.stringify({ text: 5 }), "not json"]) {
    const res = await addTask(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "text is required" });
  }
  expect(await tasks()).toEqual([]);
});

test("completing a task marks it done once and leaves the others alone", async () => {
  await addTask(JSON.stringify({ text: "one" }));
  await addTask(JSON.stringify({ text: "two" }));

  const res = await complete(1);
  expect(res.status).toBe(200);
  const [one, two] = ((await res.json()) as { tasks: Task[] }).tasks;
  expect(one?.done).toBe(true);
  expect(typeof one?.completedAt).toBe("string");
  expect(two).toMatchObject({ done: false, completedAt: null });

  await Bun.sleep(5);
  expect((await complete(1)).status).toBe(200);
  expect((await tasks())[0]?.completedAt).toBe(one!.completedAt);
});

test("completing a task that does not exist answers 404", async () => {
  for (const id of [999, "abc", "1.5"]) {
    const res = await complete(id);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "task not found" });
  }
});

test("open and completed tasks survive reopening the database file", async () => {
  await addTask(JSON.stringify({ text: "stays open" }));
  await addTask(JSON.stringify({ text: "gets done" }));
  await complete(2);
  const before = await tasks();

  db.close();
  db = openDb(join(dir, "app.db")); // reassigned so afterEach closes the reopened handle

  const after = await tasks();
  expect(after).toEqual(before);
  expect(after.map((t) => [t.text, t.done])).toEqual([
    ["stays open", false],
    ["gets done", true],
  ]);
});

function move(id: number | string, body: string) {
  return createApp(db).request(`/api/tasks/${id}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

const up = JSON.stringify({ direction: "up" });
const down = JSON.stringify({ direction: "down" });

async function openOrder(): Promise<string[]> {
  return (await tasks()).filter((t) => !t.done).map((t) => t.text);
}

test("moving a task up and down swaps it with its neighbour and answers with the whole list", async () => {
  for (const text of ["one", "two", "three"]) await addTask(JSON.stringify({ text }));

  const res = await move(2, up);
  expect(res.status).toBe(200);
  expect(((await res.json()) as { tasks: Task[] }).tasks.map((t) => t.text)).toEqual(["two", "one", "three"]);

  expect((await move(2, down)).status).toBe(200);
  expect(await openOrder()).toEqual(["one", "two", "three"]);
});

test("moving the top task up or the bottom task down changes nothing", async () => {
  for (const text of ["one", "two"]) await addTask(JSON.stringify({ text }));
  expect((await move(1, up)).status).toBe(200);
  expect((await move(2, down)).status).toBe(200);
  expect(await openOrder()).toEqual(["one", "two"]);
});

test("moving skips over done tasks, which are hidden from the open list", async () => {
  for (const text of ["one", "done", "three"]) await addTask(JSON.stringify({ text }));
  await complete(2);

  expect((await move(1, down)).status).toBe(200);
  expect(await openOrder()).toEqual(["three", "one"]);
});

test("a bad direction answers 400 and an unknown task answers 404", async () => {
  await addTask(JSON.stringify({ text: "one" }));
  for (const body of [JSON.stringify({ direction: "left" }), JSON.stringify({}), "not json"]) {
    const res = await move(1, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "direction must be up or down" });
  }
  for (const id of [999, "abc", "1.5"]) {
    const res = await move(id, up);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "task not found" });
  }
});

test("a new task order survives reopening the database file", async () => {
  for (const text of ["one", "two", "three"]) await addTask(JSON.stringify({ text }));
  await move(3, up);
  await move(3, up);

  db.close();
  db = openDb(join(dir, "app.db")); // reassigned so afterEach closes the reopened handle

  expect(await openOrder()).toEqual(["three", "one", "two"]);
});

// Calendar: the client is always a fake, and "now" is fixed at noon on Wednesday 2026-12-02.
const NOW = new Date(2026, 11, 2, 12, 0);
const TODAY = ["Conference", "All day today", "Standup", "Weekly UTC", "Late call"];

function calendarApp(fetchIcs: FetchIcs, now = NOW) {
  const calendar: CalendarConfig = { url: "https://cal.test/private/basic.ics", fetchIcs, now: () => now };
  return createApp(db, { calendar });
}

async function view(res: Response | Promise<Response>): Promise<CalendarView> {
  const r = await res;
  expect(r.status).toBe(200);
  return (await r.json()) as CalendarView;
}

const refresh = { method: "POST" };
const titles = (v: CalendarView) => (v.status === "loaded" ? v.events.map((e) => e.title) : v);
const failing: FetchIcs = () => Promise.reject(new Error("Calendar link timed out"));

test("without a link the calendar names the variable, never fetches, and tasks still work", async () => {
  const app = createApp(db);
  const notConfigured: CalendarView = { status: "not_configured", variable: "ICS_URL" };
  expect(await view(app.request("/api/calendar"))).toEqual(notConfigured);
  expect(await view(app.request("/api/calendar/refresh", refresh))).toEqual(notConfigured);
  expect(await tasks()).toEqual([]);
});

test("a configured calendar with nothing cached answers none until it is refreshed", async () => {
  let calls = 0;
  const app = calendarApp(async () => (calls++, FIXTURE_ICS));
  expect(await view(app.request("/api/calendar"))).toEqual({ status: "none", error: null });
  expect(calls).toBe(0);

  const fresh = await view(app.request("/api/calendar/refresh", refresh));
  expect(fresh).toMatchObject({ status: "loaded", fetchedAt: NOW.toISOString(), error: null });
  expect(titles(fresh)).toEqual(TODAY);

  expect(await view(app.request("/api/calendar"))).toEqual(fresh);
  expect(calls).toBe(1);
});

test("a failed refresh shows the last events with their fetch time and the error", async () => {
  await calendarApp(async () => FIXTURE_ICS).request("/api/calendar/refresh", refresh);
  const later = new Date(2026, 11, 2, 13, 0);
  const stale = await view(calendarApp(failing, later).request("/api/calendar/refresh", refresh));
  expect(stale).toMatchObject({ status: "loaded", fetchedAt: NOW.toISOString(), error: "Calendar link timed out" });
  expect(titles(stale)).toEqual(TODAY);
});

test("a failed refresh with nothing cached answers none with the error", async () => {
  expect(await view(calendarApp(failing).request("/api/calendar/refresh", refresh))).toEqual({
    status: "none",
    error: "Calendar link timed out",
  });
});

test("a response that isn't a calendar never replaces the cache", async () => {
  await calendarApp(async () => FIXTURE_ICS).request("/api/calendar/refresh", refresh);
  const stale = await view(calendarApp(async () => "not an ics").request("/api/calendar/refresh", refresh));
  expect(stale).toMatchObject({
    status: "loaded",
    fetchedAt: NOW.toISOString(),
    error: "The calendar link didn't return a calendar",
  });
  expect(titles(await view(calendarApp(failing).request("/api/calendar")))).toEqual(TODAY);
});
