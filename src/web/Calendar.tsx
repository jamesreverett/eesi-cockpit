import { useEffect, useState } from "react";
import type { CalendarView } from "../server/calendar"; // type only: a value import would pull node-ical into the page

// Sends one request to the calendar API. The server always answers 200 with a view;
// anything else is a network or server failure, shown inside this widget only.
async function request(path: string, init?: RequestInit): Promise<CalendarView> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("Couldn't reach the server");
  }
  const body = (await res.json().catch(() => null)) as CalendarView | null;
  if (!res.ok || !body?.status) throw new Error(`Couldn't load the calendar (${res.status})`);
  return body;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
// The fetch time names the day too, since a cache can be from an earlier day.
const fetched = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

// The calendar widget: today's events. It shows the cached events at once, then asks the server
// to refresh them from the link. The two requests run one after the other, so the cached answer
// can never overwrite the fresh one.
export function Calendar() {
  const [view, setView] = useState<CalendarView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setView(await request("/api/calendar"));
      setView(await request("/api/calendar/refresh", { method: "POST" }));
      setError(null);
    })().catch((e: Error) => setError(e.message));
  }, []);

  const list = { listStyle: "none", padding: 0, margin: "0.5rem 0" };
  const item = { padding: "0.25rem 0", overflowWrap: "anywhere" as const };
  const note = { color: "#666", fontSize: "0.9em" };

  return (
    <section aria-labelledby="calendar-heading">
      <h2 id="calendar-heading">Today</h2>
      {error && (
        <p role="alert" style={{ color: "#b00020" }}>
          {error}
        </p>
      )}
      {view === null && !error && <p>Loading…</p>}
      {view?.status === "not_configured" && (
        <p>
          Add <code>{view.variable}</code> to your .env file, then restart Cockpit, to see today's events.
        </p>
      )}
      {view?.status === "none" &&
        (view.error ? (
          <p role="alert" style={{ color: "#b00020" }}>
            {view.error}
          </p>
        ) : (
          !error && <p>Loading…</p>
        ))}
      {view?.status === "loaded" && (
        <>
          {view.events.length === 0 ? (
            <p>No events today.</p>
          ) : (
            <ul style={list}>
              {view.events.map((e, i) => (
                <li key={i} style={item}>
                  <strong>{e.allDay ? "All day" : time(e.start)}</strong> {e.title}
                </li>
              ))}
            </ul>
          )}
          {view.error ? (
            <p role="alert" style={note}>
              Couldn't refresh ({view.error}); showing events from {fetched(view.fetchedAt)}.
            </p>
          ) : (
            <p style={note}>Updated {fetched(view.fetchedAt)}</p>
          )}
        </>
      )}
    </section>
  );
}
