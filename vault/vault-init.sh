#!/bin/sh
# One-shot: wait for Vault, enable KV v2, store app secrets, issue a least-privilege
# token for the backend. Reads generated values from compose secrets, writes the
# backend token to the shared /vault-init volume for the backend container.
set -e
export VAULT_ADDR=http://vault:8200

for i in $(seq 1 60); do
  S=$(wget -q -O- http://vault:8200/v1/sys/seal-status 2>/dev/null || true)
  case "$S" in *'"sealed":false'*) break;; esac
  sleep 2
done

ROOT_TOKEN=$(cat /vault/root-token)
export VAULT_TOKEN="$ROOT_TOKEN"

vault secrets enable -path=secret kv-v2 2>/dev/null || true

DB_PASSWORD=$(cat /run/secrets/db_password)
JWT_SECRET=$(cat /run/secrets/jwt_secret)
ADMIN_PASSWORD=$(cat /run/secrets/admin_password)
TOTP_SECRET=$(cat /run/secrets/totp_secret)

vault kv put secret/rastabot-demo/db password="$DB_PASSWORD" >/dev/null
vault kv put secret/rastabot-demo/app jwt_secret="$JWT_SECRET" admin_username=admin admin_password="$ADMIN_PASSWORD" totp_secret="$TOTP_SECRET" >/dev/null

# Least-privilege policy: backend may only READ its own secret paths.
vault policy write rastabot-backend - <<'EOF'
path "secret/data/rastabot-demo/*" {
  capabilities = ["read"]
}
EOF

CLIENT_TOKEN=$(vault token create -policy=rastabot-backend -ttl=8h -display-name=backend-token -format=json | grep '"client_token"' | sed -E 's/.*: *"([^"]+)".*/\1/')
printf '%s' "$CLIENT_TOKEN" > /vault-init/backend_token
chown 1000:1000 /vault-init/backend_token 2>/dev/null || true   # 'node' user in node:24-alpine is uid 1000
chmod 640 /vault-init/backend_token
echo "[vault-init] secrets stored and backend token issued"