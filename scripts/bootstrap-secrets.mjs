// One-time bootstrap: generates all secrets into ./secrets (gitignored, chmod 600).
// Run BEFORE `docker compose up`. Idempotent: never overwrites existing files.
import { mkdirSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";

const dir = new URL("../secrets/", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
mkdirSync(dir, { recursive: true });

function put(name, value) {
  const p = `${dir}/${name}`;
  if (existsSync(p)) { console.log(`[secrets] keep existing ${name}`); return; }
  writeFileSync(p, value, { mode: 0o600 });
  try { chmodSync(p, 0o600); } catch {}
  console.log(`[secrets] created ${name}`);
}

put("db_password", randomBytes(24).toString("base64url"));
put("jwt_secret", randomBytes(48).toString("base64url"));
put("admin_password", randomBytes(18).toString("base64url"));

// TOTP secret (RFC 4648 base32, 20 bytes) for Google Authenticator 2FA.
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let bits = "";
for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, "0");
let totp = "";
for (let i = 0; i + 5 <= bits.length; i += 5) totp += alphabet[parseInt(bits.slice(i, i + 5), 2)];
put("totp_secret", totp);
const uri = `otpauth://totp/RastaBOT:admin?secret=${totp}&issuer=RastaBOT&algorithm=SHA1&digits=6&period=30`;
writeFileSync(`${dir}/totp-setup-uri.txt`, uri, { mode: 0o600 });
console.log("[secrets] done. admin password in secrets/admin_password; 2FA setup URI in secrets/totp-setup-uri.txt (add it to Google Authenticator).");