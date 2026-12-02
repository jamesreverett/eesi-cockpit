import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EVENT_TYPES, openDb, recordEvent } from "../src/server/db";
import { statsLines } from "./stats";

let dir: string;
let path: string;
const now = new Date(2026, 11, 2, 12, 0);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stats-test-"));
  path = join(dir, "app.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("with no database file, stats prints 0/7 and n/a and creates no file", () => {
  expect(statsLines(path, now)).toEqual(["mornings_opened_last_7_days: 0/7", "stale_reviews_over_24h: n/a"]);
  expect(existsSync(path)).toBe(false);
});

test("with an empty database, stats prints 0/7", () => {
  openDb(path).close();
  expect(statsLines(path, now)).toEqual(["mornings_opened_last_7_days: 0/7", "stale_reviews_over_24h: n/a"]);
});

test("a morning open today shows as 1/7", () => {
  const db = openDb(path);
  recordEvent(db, EVENT_TYPES.opened, new Date(2026, 11, 2, 9, 0));
  db.close(); // close before statsLines opens it, and before deleting the folder
  expect(statsLines(path, now)[0]).toBe("mornings_opened_last_7_days: 1/7");
});
