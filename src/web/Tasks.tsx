import { useEffect, useState, type FormEvent } from "react";
import type { Task } from "../server/db"; // type only: a value import would pull bun:sqlite into the page
import { taskText } from "../shared/tasks";

type TasksResponse = { tasks?: Task[]; error?: string };

// Sends one request to the tasks API and returns the list the server answered with.
// Throws with the server's error message (or a network message) when the request fails.
async function request(path: string, init?: RequestInit): Promise<Task[]> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("Couldn't reach the server");
  }
  const body = (await res.json().catch(() => ({}))) as TasksResponse;
  if (!res.ok || !body.tasks) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body.tasks;
}

// The request that adds a task with this text, or null when the text is no task:
// an empty or whitespace-only submit is not a failure, so nothing is sent and nothing is shown.
export function addRequest(text: string): RequestInit | null {
  if (taskText(text) === null) return null;
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  };
}

// The tasks widget: add a task, move it up or down, tick it off. It loads its own data, and every change
// replaces the list with the one the server returned.
export function Tasks() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    request("/api/tasks").then(setTasks, () => setError("Couldn't load tasks"));
  }, []);

  async function run(path: string, init: RequestInit): Promise<boolean> {
    setBusy(true);
    try {
      setTasks(await request(path, init));
      setError(null);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const sent = text;
    const init = addRequest(sent);
    if (!init) return;
    const ok = await run("/api/tasks", init);
    if (ok) setText((current) => (current === sent ? "" : current));
  }

  function move(id: number, direction: "up" | "down") {
    return run(`/api/tasks/${id}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction }),
    });
  }

  const open = tasks?.filter((t) => !t.done) ?? [];
  const completed = tasks?.filter((t) => t.done) ?? [];
  const list = { listStyle: "none", padding: 0, margin: "0.5rem 0" };
  const item = { padding: "0.25rem 0", overflowWrap: "anywhere" as const };

  return (
    <section aria-labelledby="tasks-heading">
      <h2 id="tasks-heading">Tasks</h2>
      <form onSubmit={add} style={{ display: "flex", gap: "0.5rem" }}>
        <input
          aria-label="New task"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add a task"
          style={{ flex: 1, minWidth: 0, width: "100%", padding: "0.4rem" }}
        />
        <button type="submit" disabled={busy}>
          Add
        </button>
      </form>
      {error && (
        <p role="alert" style={{ color: "#b00020" }}>
          {error}
        </p>
      )}
      {tasks === null && !error && <p>Loading…</p>}
      {tasks !== null && (
        <>
          <ul style={list}>
            {open.map((t, i) => (
              <li key={t.id} style={{ ...item, display: "flex", alignItems: "center", gap: "0.25rem" }}>
                <label style={{ flex: 1, minWidth: 0 }}>
                  <input
                    type="checkbox"
                    checked={false}
                    disabled={busy}
                    onChange={() => run(`/api/tasks/${t.id}/complete`, { method: "POST" })}
                  />{" "}
                  {t.text}
                </label>
                <button
                  type="button"
                  aria-label={`Move "${t.text}" up`}
                  disabled={busy || i === 0}
                  onClick={() => move(t.id, "up")}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move "${t.text}" down`}
                  disabled={busy || i === open.length - 1}
                  onClick={() => move(t.id, "down")}
                >
                  ↓
                </button>
              </li>
            ))}
          </ul>
          {open.length === 0 && <p>No open tasks.</p>}
          {completed.length > 0 && (
            <>
              <h3>Completed</h3>
              <ul style={list}>
                {completed.map((t) => (
                  <li key={t.id} style={{ ...item, textDecoration: "line-through", color: "#666" }}>
                    <label>
                      <input type="checkbox" checked disabled /> {t.text}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
