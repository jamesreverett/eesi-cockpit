import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp } from "./app";
import { openDb, recordEvent, type Task } from "./db";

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

test("events are counted by type, with zeros for types not seen", async () => {
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ opened: 0 });
  recordEvent(db, "opened");
  recordEvent(db, "opened");
  expect(await (await createApp(db).request("/api/events/count")).json()).toEqual({ opened: 2 });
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

test("a fresh database has no tasks", async () => {
  expect(await tasks()).toEqual([]);
});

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

test("stats prints the same format with no database at all", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: empty }, stdout: "pipe" });
    expect(p.stdout.toString().trim()).toBe("opened 0");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});
