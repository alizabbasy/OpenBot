import React from "react";
import { createRoot } from "react-dom/client";

function App() {
  const [health, setHealth] = React.useState(null);
  const [agents, setAgents] = React.useState([]);
  const [error, setError] = React.useState(null);

  // Calls go to the SAME origin; nginx proxies /api to the backend container.
  React.useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch((e) => setError(String(e)));
    fetch("/api/agents").then((r) => r.json()).then((d) => setAgents(d.agents ?? [])).catch(() => {});
  }, []);

  return (
    <main style={{ fontFamily: "system-ui", maxWidth: 640, margin: "4rem auto", padding: "0 1rem" }}>
      <h1>RastaBOT — containerized demo</h1>
      <p>Frontend: nginx:alpine container · Backend: node + pm2 container</p>
      <section>
        <h2>Backend health (via nginx proxy)</h2>
        {error && <p style={{ color: "crimson" }}>error: {error}</p>}
        {health ? (
          <pre style={{ background: "#111", color: "#8fdc8f", padding: 12, borderRadius: 8 }}>
            {JSON.stringify(health, null, 2)}
          </pre>
        ) : (
          <p>loading…</p>
        )}
      </section>
      <section>
        <h2>Agents</h2>
        <ul>
          {agents.map((a) => (
            <li key={a.id}>
              {a.name} — {a.role} ({a.status})
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);