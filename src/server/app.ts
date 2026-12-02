import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { EVENT_TYPES, addTask, completeTask, listTasks, moveTask, recordEvent } from "./db";

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
export function createApp(db: Database): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.text("ok"));

  // Opens. The page posts here once each time it loads; `bun run stats` counts the mornings.
  app.post("/api/opens", (c) => {
    recordEvent(db, EVENT_TYPES.opened);
    return c.body(null, 204);
  });

  // Tasks. Every route answers with the whole list, so the page always shows what the server holds.
  app.get("/api/tasks", (c) => c.json({ tasks: listTasks(db) }));
  app.post("/api/tasks", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const text = body && typeof body === "object" && "text" in body ? body.text : undefined;
    if (typeof text !== "string" || !addTask(db, text)) return c.json({ error: "text is required" }, 400);
    return c.json({ tasks: listTasks(db) }, 201);
  });
  app.post("/api/tasks/:id/complete", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || !completeTask(db, id)) return c.json({ error: "task not found" }, 404);
    return c.json({ tasks: listTasks(db) });
  });
  app.post("/api/tasks/:id/move", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const direction = body && typeof body === "object" && "direction" in body ? body.direction : undefined;
    if (direction !== "up" && direction !== "down") return c.json({ error: "direction must be up or down" }, 400);
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || !moveTask(db, id, direction)) return c.json({ error: "task not found" }, 404);
    return c.json({ tasks: listTasks(db) });
  });

  return app;
}
