// RastaBOT demo API — hardened.
// - Login layer: scrypt password hashes + HMAC-signed tokens (HS256, node:crypto only).
// - Database: PostgreSQL via parameterized queries (no string interpolation → no SQLi).
// - Secrets: fetched from HashiCorp Vault at startup; nothing sensitive hardcoded.
// - Rate limiting on /api/login. Security headers on every response.
import { createServer } from "node:http";
import { randomBytes, scryptSync, timingSafeEqual, createHmac } from "node:crypto";
import pg from "pg";

const PORT = Number(process.env.PORT ?? 4000);
const VAULT_ADDR = process.env.VAULT_ADDR ?? "http://vault:8200";
const VAULT_TOKEN_FILE = process.env.VAULT_TOKEN_FILE ?? "/run/secrets/vault_token";
const DB_HOST = process.env.DB_HOST ?? "db";
const DB_NAME = process.env.DB_NAME ?? "rastabot";
const DB_USER = process.env.DB_USER ?? "rastabot";
const TOKEN_TTL_SEC = 60 * 60; // 1h

const startedAt = new Date().toISOString();

// ---------- Vault ----------
async function vaultGet(path) {
  const { readFileSync } = await import("node:fs");
  const token = readFileSync(VAULT_TOKEN_FILE, "utf8").trim();
  const r = await fetch(`${VAULT_ADDR}/v1/${path}`, { headers: { "X-Vault-Token": token } });
  if (!r.ok) throw new Error(`vault ${path} -> ${r.status}`);
  const j = await r.json();
  return j.data?.data ?? {};
}

async function waitFor(fn, label, tries = 30, delayMs = 2000) {
  for (let i = 1; i <= tries; i++) {
    try { return await fn(); }
    catch (e) {
      if (i === tries) throw e;
      console.log(`[boot] waiting for ${label} (${i}/${tries}): ${e.message}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

// ---------- Auth helpers ----------
function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");

// ---------- TOTP (RFC 6238, Google Authenticator compatible) ----------
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(s) {
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const v = BASE32_ALPHABET.indexOf(ch);
    if (v < 0) throw new Error("bad base32");
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function base32Encode(buf) {
  let bits = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) out += BASE32_ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function totpAt(secretBase32, timeStep = Math.floor(Date.now() / 30_000)) {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(timeStep));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, "0");
}
function verifyTotp(secretBase32, code, window = 1) {
  const step = Math.floor(Date.now() / 30_000);
  const c = String(code ?? "").trim();
  if (!/^\d{6}$/.test(c)) return false;
  for (let w = -window; w <= window; w++) {
    if (timingSafeEqualSafe(totpAt(secretBase32, step + w), c)) return true;
  }
  return false;
}
function timingSafeEqualSafe(a, b) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function signToken(payload, secret) {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
function verifyToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [head, body, sig] = parts;
  const expected = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  const a = Buffer.from(sig); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.exp && Date.now() / 1000 > payload.exp) return null;
    return payload;
  } catch { return null; }
}

// ---------- Login rate limit (per IP) ----------
const attempts = new Map(); // ip -> { count, resetAt }
const RATE_WINDOW_MS = 60_000, RATE_MAX = 5;
function rateLimited(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now > rec.resetAt) { attempts.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS }); return false; }
  rec.count++;
  return rec.count > RATE_MAX;
}

// ---------- HTTP plumbing ----------
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

function readBody(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function main() {
  // Secrets come from Vault; DB credentials are NOT in env or code.
  const secrets = await waitFor(() => vaultGet("secret/data/rastabot-demo/db"), "vault");
  const app = await waitFor(() => vaultGet("secret/data/rastabot-demo/app"), "vault(app)");
  if (!secrets.password || !app.jwt_secret || !app.admin_username || !app.admin_password || !app.totp_secret) {
    throw new Error("vault secrets incomplete (secret/rastabot-demo/{db,app})");
  }

  const pool = await waitFor(async () => {
    const p = new pg.Pool({
      host: DB_HOST, database: DB_NAME, user: DB_USER, password: secrets.password,
      max: 5, connectionTimeoutMillis: 5000,
    });
    await p.query("SELECT 1");
    return p;
  }, "postgres");
  console.log("[boot] connected to postgres and vault");

  // Schema + seeds (parameterized everywhere).
  await pool.query(`CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS agents (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'idle')`);
  const userCount = await pool.query("SELECT COUNT(*)::int AS n FROM users");
  if (userCount.rows[0].n === 0) {
    await pool.query("INSERT INTO users (username, pw_hash) VALUES ($1, $2)",
      [app.admin_username, hashPassword(app.admin_password)]);
    console.log("[boot] seeded admin user from vault");
  }
  const agentCount = await pool.query("SELECT COUNT(*)::int AS n FROM agents");
  if (agentCount.rows[0].n === 0) {
    await pool.query("INSERT INTO agents (name, role, status) VALUES ($1,$2,$3),($4,$5,$6),($7,$8,$9)",
      ["Atlas", "planner", "idle", "Pulse", "researcher", "working", "Scout", "builder", "idle"]);
  }

  const server = createServer(async (req, res) => {
    const t0 = Date.now();
    const url = new URL(req.url, `http://${req.headers.host}`);
    const ip = (req.headers["x-forwarded-for"]?.split(",")[0] ?? req.socket.remoteAddress ?? "?").trim();

    const send = (code, body) => {
      res.writeHead(code, { "content-type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify(body));
      console.log(`[http] ${ip} ${req.method} ${url.pathname} -> ${code} (${Date.now() - t0}ms)`);
    };

    try {
      if (url.pathname === "/api/health") {
        const dbOk = await pool.query("SELECT 1").then(() => true).catch(() => false);
        return send(200, { ok: dbOk, service: "rastabot-demo-api", db: dbOk, startedAt, pid: process.pid });
      }

      if (url.pathname === "/api/login" && req.method === "POST") {
        if (rateLimited(ip)) return send(429, { error: "too many attempts, try later" });
        let body;
        try { body = JSON.parse(await readBody(req)); } catch { return send(400, { error: "bad json" }); }
        const { username, password, totp } = body ?? {};
        if (typeof username !== "string" || typeof password !== "string" || username.length > 100 || password.length > 200) {
          return send(400, { error: "username and password required" });
        }
        // Parameterized lookup — injection payloads are treated as literal strings.
        const r = await pool.query("SELECT id, pw_hash FROM users WHERE username = $1", [username]);
        const row = r.rows[0];
        if (!row || !verifyPassword(password, row.pw_hash)) return send(401, { error: "invalid credentials" });
        // 2FA step: TOTP code from Google Authenticator (or any RFC 6238 app).
        if (!verifyTotp(app.totp_secret, totp)) return send(401, { error: "invalid 2FA code" });
        const token = signToken({ sub: row.id, username, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC }, app.jwt_secret);
        return send(200, { token, token_type: "Bearer", expires_in: TOKEN_TTL_SEC });
      }

      if (url.pathname === "/api/agents") {
        const auth = req.headers.authorization ?? "";
        const payload = verifyToken(auth.startsWith("Bearer ") ? auth.slice(7) : "", app.jwt_secret);
        if (!payload) return send(401, { error: "missing or invalid token" });
        const r = await pool.query("SELECT id, name, role, status FROM agents ORDER BY id");
        return send(200, { agents: r.rows });
      }

      send(404, { error: "not found", path: url.pathname });
    } catch (e) {
      console.log(`[http] ${ip} ${req.method} ${url.pathname} -> 500 (${e.message})`);
      send(500, { error: "internal error" });
    }
  });

  server.listen(PORT, "0.0.0.0", () => console.log(`[rastabot-demo-api] listening on :${PORT}`));
  const shutdown = () => { server.close(); pool.end().finally(() => process.exit(0)); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => { console.error("[fatal]", e.message); process.exit(1); });