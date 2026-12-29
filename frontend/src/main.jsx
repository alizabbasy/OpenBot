import React from "react";
import { createRoot } from "react-dom/client";

const TOKEN_KEY = "rastabot_token";

function App() {
  const [token, setToken] = React.useState(() => sessionStorage.getItem(TOKEN_KEY) || "");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [totp, setTotp] = React.useState("");
  const [health, setHealth] = React.useState(null);
  const [agents, setAgents] = React.useState([]);
  const [error, setError] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch((e) => setError(String(e)));
  }, []);

  React.useEffect(() => {
    if (!token) return;
    fetch("/api/agents", { headers: { Authorization: `Bearer ${token}` } })
      .then(async (r) => {
        if (r.status === 401) { logout(); throw new Error("نشست نامعتبر یا منقضی"); }
        return r.json();
      })
      .then((d) => setAgents(d.agents ?? []))
      .catch((e) => setError(String(e.message || e)));
  }, [token]);

  async function login(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password, totp }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "ورود ناموفق");
      sessionStorage.setItem(TOKEN_KEY, d.token);
      setToken(d.token);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(""); setAgents([]);
  }

  return (
    <main style={{ fontFamily: "system-ui", maxWidth: 640, margin: "4rem auto", padding: "0 1rem" }}>
      <h1>RastaBOT — containerized demo</h1>
      <p>nginx · node+pm2 · postgres · vault — all in one compose</p>

      <section>
        <h2>Backend health</h2>
        {error && <p style={{ color: "crimson" }}>{error}</p>}
        {health ? (
          <pre style={{ background: "#111", color: "#8fdc8f", padding: 12, borderRadius: 8 }}>
            {JSON.stringify(health, null, 2)}
          </pre>
        ) : <p>loading…</p>}
      </section>

      {!token ? (
        <section>
          <h2>ورود</h2>
          <form onSubmit={login} style={{ display: "grid", gap: 8, maxWidth: 320 }}>
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="username" autoComplete="username" required />
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="password" autoComplete="current-password" required />
            <input inputMode="numeric" pattern="[0-9]*" maxLength={6} value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))} placeholder="کد ۲مرحله‌ای (Google Authenticator)" required />
            <button type="submit" disabled={busy || totp.length !== 6}>{busy ? "…" : "ورود"}</button>
          </form>
        </section>
      ) : (
        <section>
          <h2>Agents <button onClick={logout} style={{ marginLeft: 12, fontSize: 12 }}>خروج</button></h2>
          <ul>
            {agents.map((a) => (
              <li key={a.id}>{a.name} — {a.role} ({a.status})</li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);