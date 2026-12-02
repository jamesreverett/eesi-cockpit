// `bun run stats`: prints the PRD's bet signal in the same two-line format whether or not any
// data exists yet (0/7 on a fresh clone, without creating the database file).
import { existsSync } from "node:fs";
import { dbPath, morningsOpened, openDb } from "../src/server/db";

export function statsLines(path = dbPath(), now = new Date()): string[] {
  let mornings = 0;
  if (existsSync(path)) {
    const db = openDb(path);
    try {
      mornings = morningsOpened(db, now);
    } finally {
      db.close();
    }
  }
  return [`mornings_opened_last_7_days: ${mornings}/7`, "stale_reviews_over_24h: n/a"];
}

if (import.meta.main) for (const line of statsLines()) console.log(line);
