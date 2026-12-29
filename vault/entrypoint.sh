#!/bin/sh
# Vault entrypoint: persistent file storage + auto-unseal with a local key (demo-grade).
# Production: use auto-unseal (KMS/HSM) or manual unseal; never ship the key with the data.
set -e
export VAULT_ADDR=http://127.0.0.1:8200

DATA=/vault/file
KEYFILE=/vault/unseal.key

wait_up() {
  i=0
  while [ $i -lt 60 ]; do
    wget -q -O- http://127.0.0.1:8200/v1/sys/seal-status >/dev/null 2>&1 && return 0
    sleep 1; i=$((i+1))
  done
  echo "vault did not come up" >&2; exit 1
}

# Start the server in the foreground-supervised background.
vault server -config=/vault/config/config.hcl &
VPID=$!
trap 'kill $VPID 2>/dev/null' TERM INT

wait_up

STATUS=$(wget -q -O- http://127.0.0.1:8200/v1/sys/seal-status)
case "$STATUS" in
  *'"initialized":false'*)
    # First run: initialize, store unseal key + root token in the data volume.
    vault operator init -key-shares=1 -key-threshold=1 > /tmp/init.out
    grep 'Unseal Key 1' /tmp/init.out | awk '{print $NF}' > "$KEYFILE"
    grep 'Root Token' /tmp/init.out | awk '{print $NF}' > /vault/root-token
    rm -f /tmp/init.out
    chmod 600 "$KEYFILE" /vault/root-token
    sync
    STATUS=$(wget -q -O- http://127.0.0.1:8200/v1/sys/seal-status)
    ;;
esac

case "$STATUS" in
  *'"sealed":true'*)
    vault operator unseal "$(cat "$KEYFILE")" >/dev/null
    ;;
esac

echo "[vault] ready"
wait $VPID