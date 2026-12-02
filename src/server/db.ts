import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so both import this list instead of typing the strings. Add your product's events here.
export const EVENT_TYPES = ["opened"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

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
  return db;
}

export function recordEvent(db: Database, type: EventType, at = new Date()): void {
  db.query("INSERT INTO events (type, at) VALUES (?, ?)").run(type, at.toISOString());
}

/** How many events of each type were recorded. Types with none still appear, with 0. */
export function countEvents(db: Database): Record<EventType, number> {
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const rows = db.query("SELECT type, COUNT(*) AS n FROM events GROUP BY type").all() as { type: string; n: number }[];
  for (const row of rows) {
    if ((EVENT_TYPES as readonly string[]).includes(row.type)) counts[row.type as EventType] = row.n;
  }
  return counts;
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

/** Adds a task at the bottom of the list. Text is trimmed; empty text adds nothing and returns null. */
export function addTask(db: Database, text: string, at = new Date()): Task | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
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
