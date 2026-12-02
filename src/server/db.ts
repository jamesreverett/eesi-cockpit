import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { taskText } from "../shared/tasks";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so code writes `EVENT_TYPES.opened` instead of typing the string. Add your product's events here.
export const EVENT_TYPES = { opened: "opened" } as const;
export type EventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

// Every outside source whose last successful response is cached, named once. GitHub adds its key in Phase 3.
export const SOURCES = { calendar: "calendar" } as const;
export type Source = (typeof SOURCES)[keyof typeof SOURCES];

/** Where the app's SQLite file lives: `DATA_DIR/app.db`. The server writes it and `bun run stats` reads it. */
export function dbPath(dataDir = process.env.DATA_DIR ?? "data"): string {
  return join(dataDir, "app.db");
}

// One SQLite file holds the app's data. Tables are created here, and schema changes
// are additive: add a table or a column, never drop or rename one.
export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS source_cache (
    source TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );`);
  return db;
}

export function recordEvent(db: Database, type: EventType, at = new Date()): void {
  db.query("INSERT INTO events (type, at) VALUES (?, ?)").run(type, at.toISOString());
}

/**
 * The bet's number: how many distinct local dates in the last 7 (today and the 6 before it)
 * have an open before 10:00 local time, the server machine's time zone.
 */
export function morningsOpened(db: Database, now = new Date()): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const rows = db
    .query("SELECT at FROM events WHERE type = ? AND at >= ? AND at <= ?")
    .all(EVENT_TYPES.opened, start.toISOString(), now.toISOString()) as { at: string }[];
  const mornings = new Set<string>();
  for (const { at } of rows) {
    const d = new Date(at);
    if (d.getHours() < 10) mornings.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
  }
  return mornings.size;
}

/** A task as the API and the UI see it. Rows are mapped to this shape only in `toTask`. */
export type Task = {
  id: number;
  text: string;
  done: boolean;
  position: number;
  createdAt: string;
  completedAt: string | null;
};

type TaskRow = { id: number; text: string; done: number; position: number; created_at: string; completed_at: string | null };

const TASK_COLUMNS = "id, text, done, position, created_at, completed_at";

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    text: row.text,
    done: row.done === 1,
    position: row.position,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function getTask(db: Database, id: number): Task | null {
  const row = db.query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).get(id) as TaskRow | null;
  return row ? toTask(row) : null;
}

/** Every task, in list order. */
export function listTasks(db: Database): Task[] {
  const rows = db.query(`SELECT ${TASK_COLUMNS} FROM tasks ORDER BY position, id`).all() as TaskRow[];
  return rows.map(toTask);
}

/** Adds a task at the bottom of the list, saved as `taskText` of the input; input that is no task adds nothing and returns null. */
export function addTask(db: Database, text: string, at = new Date()): Task | null {
  const trimmed = taskText(text);
  if (trimmed === null) return null;
  const { lastInsertRowid } = db
    .query(
      `INSERT INTO tasks (text, done, position, created_at)
       SELECT ?, 0, COALESCE(MAX(position), -1) + 1, ? FROM tasks`,
    )
    .run(trimmed, at.toISOString());
  return getTask(db, Number(lastInsertRowid));
}

/**
 * Marks a task done. Completing is one-way, and completing a done task changes nothing,
 * so it keeps its first completed time. Returns null when no task has this id.
 */
export function completeTask(db: Database, id: number, at = new Date()): Task | null {
  db.query("UPDATE tasks SET done = 1, completed_at = ? WHERE id = ? AND done = 0").run(at.toISOString(), id);
  return getTask(db, id);
}

/**
 * Moves an open task one place up or down among the open tasks, by swapping positions with its
 * nearest open neighbour in list order. Done tasks are hidden from the open list, so they are
 * skipped over and never move. A done task, or one already at that end, changes nothing.
 * Returns null when no task has this id.
 */
export function moveTask(db: Database, id: number, direction: "up" | "down"): Task | null {
  const task = getTask(db, id);
  if (!task || task.done) return task;
  const [cmp, order] = direction === "up" ? ["<", "DESC"] : [">", "ASC"];
  const neighbour = db
    .query(
      `SELECT id, position FROM tasks
       WHERE done = 0 AND (position, id) ${cmp} (?, ?)
       ORDER BY position ${order}, id ${order} LIMIT 1`,
    )
    .get(task.position, task.id) as { id: number; position: number } | null;
  if (!neighbour) return task;
  db.transaction(() => {
    db.query("UPDATE tasks SET position = ? WHERE id = ?").run(neighbour.position, task.id);
    db.query("UPDATE tasks SET position = ? WHERE id = ?").run(task.position, neighbour.id);
  })();
  return getTask(db, id);
}

/** The last successful response from an outside source, and when it was fetched. Null when there is none. */
export function readSourceCache(db: Database, source: Source): { body: string; fetchedAt: string } | null {
  const row = db.query("SELECT body, fetched_at FROM source_cache WHERE source = ?").get(source) as {
    body: string;
    fetched_at: string;
  } | null;
  return row ? { body: row.body, fetchedAt: row.fetched_at } : null;
}

/** Replaces a source's cached response. */
export function writeSourceCache(db: Database, source: Source, body: string, at = new Date()): void {
  db.query(
    `INSERT INTO source_cache (source, body, fetched_at) VALUES (?, ?, ?)
     ON CONFLICT(source) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at`,
  ).run(source, body, at.toISOString());
}
