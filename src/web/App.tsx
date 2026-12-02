import { useEffect } from "react";
import { Calendar } from "./Calendar";
import { Tasks } from "./Tasks";

// The page. Each widget is its own component that loads its own data.
export function App() {
  // Record this open for `bun run stats`. A failure is logged and never touches the widgets.
  useEffect(() => {
    fetch("/api/opens", { method: "POST" }).then(
      (res) => {
        if (!res.ok) console.error("Couldn't record this open", res.status);
      },
      (e) => console.error("Couldn't record this open", e),
    );
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, margin: "2rem auto", padding: "0 1rem" }}>
      <h1>Cockpit</h1>
      <Calendar />
      <Tasks />
    </main>
  );
}
