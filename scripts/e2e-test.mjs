// End-to-end test of the containerized stack (run on host against localhost:8080).
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = "http://127.0.0.1:8080";
const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totpNow() {
  const s = readFileSync(new URL("../secrets/totp_secret", import.meta.url), "utf8").trim();
  let bits = "";
  for (const c of s) bits += A.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{1,8}/g).map((b) => parseInt(b, 2)));
  const step = Math.floor(Date.now() / 30_000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", key).update(buf).digest();
  const o = h[19] & 0xf;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
}
const ADMIN_PW = readFileSync(new URL("../secrets/admin_password", import.meta.url), "utf8").trim();

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

// 1. health
{
  const r = await fetch(`${BASE}/api/health`);
  const j = await r.json();
  check("health: database ok", j.db === true && j.ok === true);
}

// 2. login: wrong password
{
  const r = await fetch(`${BASE}/api/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "wrong", totp: totpNow() }),
  });
  check("login: wrong password rejected (401)", r.status === 401);
}

// 3. login: correct password, wrong TOTP
{
  const r = await fetch(`${BASE}/api/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: ADMIN_PW, totp: "000000" }),
  });
  const j = await r.json();
  check("login: wrong 2FA code rejected (401)", r.status === 401 && /2FA/.test(j.error || ""));
}

// 4. login: SQL injection in username
{
  const r = await fetch(`${BASE}/api/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin' OR '1'='1", password: "x", totp: "111111" }),
  });
  check("login: SQL injection rejected (401)", r.status === 401);
}

// 5. login: correct credentials + valid TOTP
let token = "";
{
  const r = await fetch(`${BASE}/api/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: ADMIN_PW, totp: totpNow() }),
  });
  const j = await r.json();
  token = j.token || "";
  check("login: correct password + Google Authenticator code → JWT", r.status === 200 && !!token);
}

// 6. protected route without token
{
  const r = await fetch(`${BASE}/api/agents`);
  check("agents: no token → 401", r.status === 401);
}

// 7. protected route with forged token
{
  const r = await fetch(`${BASE}/api/agents`, { headers: { Authorization: "Bearer ***" } });
  check("agents: forged token → 401", r.status === 401);
}

// 8. protected route with valid token
{
  const r = await fetch(`${BASE}/api/agents`, { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json();
  check("agents: valid token → data from Postgres", r.status === 200 && Array.isArray(j.agents) && j.agents.length === 3);
}

// 9. security headers on frontend
{
  const r = await fetch(`${BASE}/`);
  check("headers: X-Frame-Options DENY", r.headers.get("x-frame-options") === "DENY");
  check("headers: CSP", !!r.headers.get("content-security-policy"));
  check("headers: HSTS", r.headers.get("strict-transport-security") !== null);
  check("headers: nosniff", r.headers.get("x-content-type-options") === "nosniff");
}

// 10. rate limit on login (6 rapid bad attempts → 429)
{
  let last = 0;
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`${BASE}/api/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "attacker", password: "x".repeat(10), totp: "111111" }),
    });
    last = r.status;
  }
  check("rate limit: 6th bad login → 429", last === 429, `last status ${last}`);
}

// 11. static frontend served
{
  const r = await fetch(`${BASE}/`);
  const t = await r.text();
  check("frontend: SPA served by nginx", r.status === 200 && t.includes("<div id=\"root\">"));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);