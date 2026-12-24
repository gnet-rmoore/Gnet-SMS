#!/usr/bin/env bash
# Deploy connectivity report (Lightsail SSH).
#
# Runs inside the deploy job and prints a structured report so a failed deploy
# can be attributed to DNS, a stopped/changed host, a firewall, or auth.
# It never fails the job: the deploy attempt that follows is the source of
# truth, this only explains it.
#
# Inputs (env): HOST, USER (ssh user), optional SSH_PORT, PROBE_TIMEOUT,
# KEY_FILE (defaults to ~/.ssh/lightsail.pem).
# Also prints the runner egress IP to help with firewall allowlisting.
set -uo pipefail

HOST_NAME="${HOST:-}"
SSH_USER="${USER:-}"
PORT="${SSH_PORT:-22}"
PROBE_TIMEOUT="${PROBE_TIMEOUT:-10}"
KEY_FILE="${KEY_FILE:-$HOME/.ssh/lightsail.pem}"

echo "===== DEPLOY CONNECTIVITY REPORT ====="
echo "time:              $(date -u +%FT%TZ)"
echo "target:            ${SSH_USER}@${HOST_NAME}"
echo "ssh port:          ${PORT}"
echo "key file:          ${KEY_FILE} ($([ -f "$KEY_FILE" ] && echo present || echo MISSING))"
echo "runner egress IP:  $(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || echo unknown)"
echo "note: ICMP is often blocked; TCP/SSH results are authoritative."

section() { echo; echo "--- $1 ---"; }

if [ -z "$HOST_NAME" ]; then
  echo "FATAL: HOST is empty (check the LIGHTSAIL_HOSTNAME secret)."
  exit 0
fi

section "DNS"
if getent ahosts "$HOST_NAME"; then
  echo "PASS: name resolves"
else
  echo "FAIL: name does not resolve"
fi
if command -v dig >/dev/null 2>&1; then
  echo "A:    $(dig +short A "$HOST_NAME" | tr '\n' ' ')"
  echo "AAAA: $(dig +short AAAA "$HOST_NAME" | tr '\n' ' ')"
fi

section "ICMP (informational)"
if command -v ping >/dev/null 2>&1; then
  ping -c 2 -W 2 "$HOST_NAME" 2>&1 | tail -n 3 || true
else
  echo "ping not installed"
fi

section "TCP reachability"
for port in "$PORT" 80 443; do
  if timeout "$PROBE_TIMEOUT" bash -c "exec 3<>/dev/tcp/${HOST_NAME}/${port}" 2>/dev/null; then
    echo "PASS: ${HOST_NAME}:${port} reachable"
  else
    echo "FAIL: ${HOST_NAME}:${port} unreachable within ${PROBE_TIMEOUT}s"
  fi
done

section "SSH banner"
banner="$(
  timeout "$PROBE_TIMEOUT" bash -c "
    exec 3<>/dev/tcp/${HOST_NAME}/${PORT}
    IFS= read -r -t 5 line <&3
    printf '%s' \"\$line\"
  " 2>/dev/null || true
)"
if [ -n "$banner" ]; then
  echo "PASS: ${banner}"
else
  echo "FAIL: no SSH banner on port ${PORT} (sshd not listening, blocked, or host down)"
fi

section "SSH handshake + auth (remote command: true)"
ssh -vv -i "$KEY_FILE" \
  -o ConnectTimeout="$PROBE_TIMEOUT" \
  -o BatchMode=yes \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -p "$PORT" \
  "${SSH_USER}@${HOST_NAME}" true 2>&1 | tail -n 45 || true

section "SUMMARY"
echo "If DNS fails:          the HOST secret is wrong."
echo "If TCP fails:          instance down, public IP changed, or firewall blocks 22."
echo "If TCP works, SSH fails: see the last ssh debug lines (key/auth/host key)."
echo "Allowlist the runner egress IP above if the Lightsail firewall is restricted."
echo "===== END REPORT ====="
exit 0
