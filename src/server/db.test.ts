// Pinned to a zone that differs from UTC, so a rule that reads UTC hours instead of local ones fails.
// Bun's test runner otherwise defaults to UTC, where the two agree.
process.env.TZ = "America/Chicago";

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { EVENT_TYPES, morningsOpened, openDb, recordEvent } from "./db";

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "db-test-"));
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

// Fixed local times in the pinned zone. Months are 0-based: 11 is December.
const now = new Date(2026, 11, 2, 12, 0);
const open = (...at: [number, number, number, number, number]) => recordEvent(db, EVENT_TYPES.opened, new Date(...at));

test("no opens count as no mornings", () => {
  expect(morningsOpened(db, now)).toBe(0);
});

test("an open before 10:00 today counts, one at 10:00 does not", () => {
  open(2026, 11, 2, 10, 0);
  expect(morningsOpened(db, now)).toBe(0);
  open(2026, 11, 2, 9, 59);
  expect(morningsOpened(db, now)).toBe(1);
});

test("two opens the same morning count once", () => {
  open(2026, 11, 2, 8, 0);
  open(2026, 11, 2, 9, 0);
  expect(morningsOpened(db, now)).toBe(1);
});

test("an open 6 days back counts, one 7 days back does not", () => {
  open(2026, 10, 25, 9, 0);
  expect(morningsOpened(db, now)).toBe(0);
  open(2026, 10, 26, 9, 0);
  expect(morningsOpened(db, now)).toBe(1);
});

test("each morning in the window counts, afternoons do not", () => {
  open(2026, 11, 2, 9, 0);
  open(2026, 11, 1, 7, 30);
  open(2026, 10, 29, 0, 0);
  open(2026, 10, 30, 15, 0);
  expect(morningsOpened(db, now)).toBe(3);
});
