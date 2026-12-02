import { serveStatic } from "hono/bun";
import { createApp } from "./app";
import { calendarConfig } from "./calendar";
import { dbPath, openDb } from "./db";

// Production mode: one process serves the API and the built UI from dist/.
const port = Number(process.env.PORT ?? 3000);
const db = openDb(dbPath());
const app = createApp(db, { calendar: calendarConfig() });
app.use("/*", serveStatic({ root: "./dist" }));
app.get("*", serveStatic({ path: "./dist/index.html" }));

Bun.serve({ port, hostname: "127.0.0.1", fetch: app.fetch });
console.log(`App on http://127.0.0.1:${port}`);
