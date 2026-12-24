#!/usr/bin/env bash
# Deploy TLS failure diagnostic + root-cause report.
#
# Called from the GitHub Actions "Health check" step when HTTPS verification
# fails. Never fails the job; it prints a single, explicit ROOT CAUSE verdict
# covering DNS, host reachability, SSH/auth, Caddy config, the on-demand TLS
# ask endpoint, ACME issuance, rate limits, and certificate validity.
#
# Inputs (env):
#   PUBLIC_URL  canonical URL, e.g. https://gnetsms.com
#   HOST        Lightsail hostname or IP (may contain stray whitespace/newlines)
#   USER        SSH user (may contain stray whitespace/newlines)
#   DIR         remote deploy directory (may contain stray whitespace/newlines)
#   KEY_FILE    default: $HOME/.ssh/lightsail.pem
set -uo pipefail

PUBLIC_URL="${PUBLIC_URL:-https://gnetsms.com}"
KEY_FILE="${KEY_FILE:-$HOME/.ssh/lightsail.pem}"
normalize() { printf '%s' "$1" | tr -d '\r\n' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'; }
HOST_RAW="${HOST:-}"
USER_RAW="${USER:-}"
DIR_RAW="${DIR:-}"
HOST="$(normalize "$HOST_RAW")"
USER="$(normalize "$USER_RAW")"
DIR="$(normalize "$DIR_RAW")"
if [ "$HOST" != "$HOST_RAW" ] || [ "$USER" != "$USER_RAW" ] || [ "$DIR" != "$DIR_RAW" ]; then
  echo "::warning::Lightsail deploy secrets contained stray whitespace/newlines; normalized before use."
fi

host_only="$(printf '%s' "$PUBLIC_URL" | sed -E 's#^https?://##; s#/.*$##; s#:[0-9]+$##')"
report="$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/deploy-tls-report.$$")"
: > "$report"
log() { printf '%s\n' "$*" | tee -a "$report"; }

log "================= DEPLOY TLS DIAGNOSTIC REPORT ================="
log "time:              $(date -u +%FT%TZ)"
log "url:               ${PUBLIC_URL}"
log "host header:       ${host_only}"
log "ssh target:        ${USER}@${HOST}"
log "remote dir:        ${DIR} (${#DIR} chars, normalized)"
log "key file:          ${KEY_FILE} ($([ -f "$KEY_FILE" ] && echo present || echo MISSING))"

# --- Collectors (findings are appended to $report) --------------------------
has() { grep -Eiq "$1" "$report"; }

echo
echo "--- 1. Runner DNS / TCP / HTTP / TLS ---"
if command -v getent >/dev/null 2>&1; then
  getent ahosts "$host_only" | tee -a "$report" || echo "FAIL: ${host_only} does not resolve" | tee -a "$report"
fi
for port in 22 80 443; do
  if timeout 8 bash -c "exec 3<>/dev/tcp/${host_only}/${port}" 2>/dev/null; then
    log "TCP ${port}: PASS"
  else
    log "TCP ${port}: FAIL (unreachable within 8s)"
  fi
done
code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${host_only}/" 2>/dev/null || echo 000)"
log "HTTP :80 / -> ${code}"
ask_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${host_only}/api/public/domain-tls-ask?domain=${host_only}" 2>/dev/null || echo 000)"
log "HTTP ask endpoint -> ${ask_code}"
ask_body="$(curl -sS --max-time 10 "http://${host_only}/api/public/domain-tls-ask?domain=${host_only}" 2>/dev/null || true)"
log "ask body: ${ask_body:-<empty>}"
acme_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${host_only}/.well-known/acme-challenge/deploy-probe" 2>/dev/null || echo 000)"
log "HTTP ACME challenge probe -> ${acme_code}"
curl -sv --max-time 12 -o /dev/null "${PUBLIC_URL}" 2>&1 \
  | grep -Ei 'Trying|Connected|TLS|SSL|ALPN|certificate|subject:|issuer:|expire|alert|error|HTTP/' \
  | head -n 50 >> "$report" || true
cat "$report" | sed -n '/^\*   Trying/,$p' | head -n 50

# --- 2. Host-side Caddy/edge diagnostics (stdin script, positional args) ---
echo
echo "--- 2. Host edge / Caddy diagnostics ---"
if [ -z "$HOST" ] || [ -z "$USER" ] || [ -z "$DIR" ] || [ ! -f "$KEY_FILE" ]; then
  log "HOST_DIAG: SKIPPED (missing HOST/USER/DIR secret or key file)"
else
  ssh -i "$KEY_FILE" -o ConnectTimeout=15 -o BatchMode=yes \
    -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    "${USER}@${HOST}" bash -s -- "$DIR" "$host_only" <<'REMOTE' 2>&1 | tee -a "$report" || true
set +e
REMOTE_DIR="$1"
REMOTE_DOMAIN="$2"
cd "$REMOTE_DIR" || { echo "HOST_DIAG: cd failed to $REMOTE_DIR"; exit 1; }
dc() { docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.hub.yml --profile edge "$@"; }

echo '=== host disk / compose ps ==='
df -h / 2>&1 | head -n 3
dc ps -a --format 'table {{.Name}}\t{{.Status}}' 2>&1 | grep -E 'NAME|edge|api-gateway|identity|frontend-spa' || true

echo '=== edge container state / restarts ==='
docker inspect --format 'name={{.Name}} state={{.State.Status}} restarts={{.RestartCount}} exit={{.State.ExitCode}}' \
  "$(dc ps -q edge)" 2>&1 || true

echo '=== edge env (non-secret keys only) ==='
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$(dc ps -q edge)" 2>/dev/null \
  | grep -E '^(ACME_EMAIL|APP_DOMAIN|ACME_CA)=' || true

echo '=== caddy adapt (TLS policy excerpt) ==='
dc exec -T edge caddy adapt --config /etc/caddy/Caddyfile --pretty 2>&1 \
  | grep -Ei -A 4 -B 2 'on_demand|ask|email|automation|issuer' | head -n 60 || true

echo '=== caddy certificates ==='
dc exec -T edge caddy list-certificates 2>&1 | head -n 80 || true

echo '=== ask from inside edge container ==='
dc exec -T edge wget -qO- -T 8 "http://api-gateway:8081/api/public/domain-tls-ask?domain=${REMOTE_DOMAIN}" 2>&1 || true
echo

echo '=== host HTTP-01 challenge path ==='
curl -sS -o /dev/null -w 'host http://%s/.well-known/acme-challenge/probe -> %{http_code}\n' \
  "http://${REMOTE_DOMAIN}/.well-known/acme-challenge/deploy-probe" --max-time 8 2>&1 || true

echo '=== listeners on 80/443 ==='
(ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | grep -E ':80 |:443 ' || true

echo '=== Caddy storage (cert dirs) ==='
dc exec -T edge sh -c 'ls -la /data/caddy/certificates/ 2>&1; find /data/caddy/certificates -maxdepth 3 -type f 2>/dev/null | head -n 30' || true

echo '=== edge logs (tail 250) ==='
dc logs --no-color --tail=250 edge 2>&1 || true

echo '=== edge ACME/error lines ==='
dc logs --no-color --tail=1000 edge 2>&1 \
  | grep -Ei 'error|acme|certificat|challenge|permission|rate.limit|too many|invalid|denied|timeout|refused|ask|on.demand|issued|obtain' \
  | tail -n 80 || true
REMOTE
fi

# --- 3. Verdict -------------------------------------------------------------
echo
echo "================= ROOT CAUSE VERDICT ================="
verdict=""
explain=""

if has '^HOST_DIAG: cd failed|^open /.*/docker-compose.yml: no such file'; then
  verdict="Remote deploy directory is wrong or the secret has stray whitespace/newlines"
  explain="Normalize LIGHTSAIL_DEPLOY_DIR; the diagnostic could not cd into the compose directory."
elif has 'Permission denied \(publickey\)|Auth failed|Load key'; then
  verdict="SSH authentication failed (key/user secret mismatch)"
  explain="LIGHTSAIL_SSH_USER or the Lightsail SSH key no longer matches the instance."
elif has '^name=.*state=exited|^name=.*state=restarting|no such service: edge'; then
  verdict="Edge container is exited/restarting"
  explain="Inspect dc logs edge and the compose config/image for the crash cause."
elif has 'Error adapting configuration|adapt:.*error|caddyfile:.*unknown|unrecognized directive'; then
  verdict="Caddyfile failed to adapt (configuration syntax error)"
  explain="Fix docker/edge/Caddyfile; the caddy adapt output above pinpoints the directive."
elif has 'TCP 22: FAIL|Connection timed out' && has 'TCP 80: FAIL' && has 'TCP 443: FAIL'; then
  verdict="Instance is offline or LIGHTSAIL_HOSTNAME points to the wrong IP"
  explain="All ports are unreachable; check Lightsail state and static IP."
elif has 'does not resolve|nodename nor servname|Name or service not known'; then
  verdict="DNS resolution failed for the public hostname"
  explain="Point the domain A/AAAA record at the Lightsail static IP."
elif has 'HTTP ask endpoint -> 404|"allow":false|certificate not allowed by permission module'; then
  verdict="Caddy on-demand TLS permission denied by domain-tls-ask"
  explain="Identity domainTlsAsk did not authorize ${host_only}. Check APP_URL/APP_DOMAIN/PLATFORM_HOSTS in identity .env."
elif has 'HTTP ask endpoint -> 000|checking http://api-gateway:8081|connection refused|dial tcp' && has 'api-gateway'; then
  verdict="Caddy cannot reach the internal ask endpoint (api-gateway:8081)"
  explain="Check edge/api-gateway/identity containers are running on the same compose network."
elif ! has 'HOST_DIAG: SKIPPED' && { has 'ACME_EMAIL=ops@localhost|^ACME_EMAIL=$' || ! has '^ACME_EMAIL='; }; then
  verdict="Invalid or missing ACME_EMAIL (Let's Encrypt rejects ops@localhost)"
  explain="Set ACME_EMAIL to a real deliverable address in .env and restart edge."
elif has 'too many certificates|rate limit|too many failed authorizations|Retry-After|urn:ietf:params:acme:error:rateLimited'; then
  verdict="Let's Encrypt ACME rate limit hit"
  explain="Wait out the Retry-After window (or use staging/ACME account with different email); avoid repeated issuance attempts."
elif has 'invalid contact|urn:ietf:params:acme:error:invalidContact|unauthorized|account' && has 'acme'; then
  verdict="ACME account/contact rejected by the CA"
  explain="Fix ACME_EMAIL and clear/regenerate Caddy's ACME account in the sms_caddy_data volume."
elif has 'urn:ietf:params:acme:error:connection|NXDOMAIN|incorrect TXT|unauthorized.*challenge|403|404.*well-known|challenge failed|no route to host|timeout.*acme'; then
  verdict="ACME HTTP-01 challenge failed (CA cannot fetch the token on port 80)"
  explain="Verify port 80 is publicly reachable and that Caddy handles /.well-known/acme-challenge/."
elif has 'TLS alert, internal error' && has 'TLSv1.3 \(IN\)' && ! has 'Certificate'; then
  verdict="Caddy aborted the TLS handshake before presenting any certificate"
  explain="Caddy's on-demand cert load/issuance failed; inspect the edge ACME/error lines above for the specific CA error."
elif has 'certificate has expired|certificate is not valid|self-signed|self signed|unknown authority'; then
  verdict="Certificate served but not trusted/expired"
  explain="Let Caddy renew the cert or replace it with a valid Let's Encrypt certificate."
elif has 'TCP 80: FAIL'; then
  verdict="Port 80 is unreachable (blocks ACME HTTP-01 issuance)"
  explain="Open inbound port 80 on Lightsail firewall."
elif has 'TCP 443: FAIL'; then
  verdict="Port 443 is unreachable"
  explain="Open inbound port 443 on Lightsail firewall."
else
  verdict="No single hard failure matched; likely first-issuance timing or transient ACME outage"
  explain="Re-run after a short wait; the edge logs above show the last Caddy/ACME events."
fi

log "VERDICT: ${verdict}"
log "ACTION:  ${explain}"
log "======================================================"
exit 0
