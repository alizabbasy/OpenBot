// Build step, runs on the host (outside any container). Produces the deploy artifact dist/.
import { mkdirSync, copyFileSync, writeFileSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
copyFileSync("src/server.js", "dist/server.js");
writeFileSync(
  "dist/build-info.json",
  JSON.stringify({ builtAt: new Date().toISOString(), commit: process.env.GIT_SHA ?? "local" }, null, 2),
);
console.log("[build] backend artifact ready: backend/dist");