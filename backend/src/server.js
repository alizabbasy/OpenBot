// Backend source. Built (bundled/copied) OUTSIDE the container into dist/ by build.mjs,
// then the dist artifact is copied into the image. No runtime deps: plain node:http.
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 4000);
const startedAt = new Date().toISOString();
let hits = 0;

const server = createServer((req, res) => {
  hits++;
  const url = new URL(req.url, `http://${req.headers.host}`);

  const send = (code, body, type = "application/json") => {
    res.writeHead(code, {
      "content-type": type,
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };

  if (url.pathname === "/api/health") {
    return send(200, { ok: true, service: "rastabot-demo-api", startedAt, pid: process.pid });
  }
  if (url.pathname === "/api/agents") {
    return send(200, {
      agents: [
        { id: "a1", name: "Atlas", role: "planner", status: "idle" },
        { id: "a2", name: "Pulse", role: "researcher", status: "working" },
        { id: "a3", name: "Scout", role: "builder", status: "idle" },
      ],
    });
  }
  send(404, { error: "not found", path: url.pathname });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[rastabot-demo-api] listening on :${PORT}`);
});