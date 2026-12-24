#!/usr/bin/env bash
# Deploy TLS failure diagnostic + exact root-cause report.
#
# Called from the GitHub Actions "Health check" step when HTTPS verification
# fails. Never fails the job; prints structured evidence and one explicit
# ROOT CAUSE verdict covering DNS, host reachability, SSH/auth, deploy dir,
# Caddy config/state, internal and public ask endpoints, ACME issuance, rate
# limits, stale accounts, and certificate validity.
#
# Inputs (env):
#   PUBLIC_URL      canonical URL, e.g. https://gnetsms.com
#   HOST, USER, DIR Lightsail SSH secrets (may contain stray whitespace/newlines)
#   KEY_FILE        default: $HOME/.ssh/lightsail.pem
#   VERDICT_REPORT  optional: run verdict-only against an existing report file
#                   (used by local tests; skips all network/SSH checks)
set -uo pipefail

PUBLIC_URL="${PUBLIC_URL:-https://gnetsms.com}"
KEY_FILE="${KEY_FILE:-$HOME/.ssh/lightsail.pem}"
normalize() { printf '%s' "$1" | tr -d '\r\n' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'; }
# Single-quote a value for safe interpolation into a remote shell command.
sq_escape() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

HOST_RAW="${HOST:-}"
USER_RAW="${USER:-}"
DIR_RAW="${DIR:-}"
HOST="$(normalize "$HOST_RAW")"
USER="$(normalize "$USER_RAW")"
DIR="$(normalize "$DIR_RAW")"
if [ "$HOST" != "$HOST_RAW" ] || [ "$USER" != "$USER_RAW" ] || [ "$DIR" != "$DIR_RAW" ]; then
  echo "::warning::Lightsail deploy secrets contained stray whitespace/newlines; normalized before use."
fi

host_only="$(printf '%s' "$PUBLIC_URL" \
  | sed -E 's#^https?://##; s#/.*$##; s#:[0-9]+$##' \
  | tr '[:upper:]' '[:lower:]')"

VERDICT_REPORT="${VERDICT_REPORT:-}"
if [ -n "$VERDICT_REPORT" ]; then
  report="$VERDICT_REPORT"
else
  report="$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/deploy-tls-report.$$")"
  trap 'rm -f "$report" 2>/dev/null || true' EXIT
  : > "$report"
fi

log() { printf '%s\n' "$*" | tee -a "$report"; }
has() { grep -Eiq "$1" "$report"; }
marker() { grep -Eq "^$1" "$report"; }
evidence_line() {
  grep -Eio "$1" "$report" | head -n 1 || true
}

if [ -z "$VERDICT_REPORT" ]; then
log "================= DEPLOY TLS DIAGNOSTIC REPORT ================="
log "time:              $(date -u +%FT%TZ)"
log "url:               ${PUBLIC_URL}"
log "host header:       ${host_only}"
log "ssh target:        ${USER}@${HOST}"
log "remote dir:        ${DIR} (${#DIR} chars, normalized)"
log "key file:          ${KEY_FILE} ($([ -f "$KEY_FILE" ] && echo present || echo MISSING))"

# --- 1. Runner DNS / TCP / HTTP / TLS ---------------------------------------
echo
echo "--- 1. Runner DNS / TCP / HTTP / TLS ---"
if command -v getent >/dev/null 2>&1; then
  if getent ahosts "$host_only" >/dev/null 2>&1; then
    getent ahosts "$host_only" | tee -a "$report"
    log "CHECK_DNS: PASS"
  else
    log "CHECK_DNS: FAIL (${host_only} does not resolve)"
  fi
elif command -v nslookup >/dev/null 2>&1 && nslookup "$host_only" >/dev/null 2>&1; then
  log "CHECK_DNS: PASS"
else
  log "CHECK_DNS: UNKNOWN (no getent/nslookup; TCP checks below confirm resolution)"
fi
for port in 22 80 443; do
  if timeout 8 bash -c "exec 3<>/dev/tcp/${host_only}/${port}" 2>/dev/null; then
    log "CHECK_TCP_${port}: PASS"
  else
    log "CHECK_TCP_${port}: FAIL (unreachable within 8s)"
  fi
done

code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${host_only}/" 2>/dev/null || echo 000)"
ask_body="$(curl -sS --max-time 10 "http://${host_only}/api/public/domain-tls-ask?domain=${host_only}" 2>/dev/null || true)"
ask_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${host_only}/api/public/domain-tls-ask?domain=${host_only}" 2>/dev/null || echo 000)"
acme_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${host_only}/.well-known/acme-challenge/deploy-probe" 2>/dev/null || echo 000)"
log "CHECK_HTTP_80: ${code}"
log "CHECK_ASK_PUBLIC: ${ask_code} ${ask_body:-<empty>}"
log "CHECK_ACME_PROBE: ${acme_code}"

tls_out="$(curl -sv --max-time 12 -o /dev/null "${PUBLIC_URL}" 2>&1 || true)"
tls_lines="$(printf '%s\n' "$tls_out" \
  | grep -Ei 'Trying|Connected|TLS|SSL|ALPN|certificate|subject:|issuer:|expire|alert|error|HTTP/' \
  | head -n 50 || true)"
if [ -n "$tls_lines" ]; then
  printf '%s\n' "$tls_lines" >> "$report"
  printf '%s\n' "$tls_lines"
fi
if printf '%s\n' "$tls_out" | grep -Eqi 'TLS alert, internal error'; then
  log "CHECK_TLS: INTERNAL_ERROR (handshake aborted with no certificate)"
elif printf '%s\n' "$tls_out" | grep -Eqi 'certificate has expired'; then
  log "CHECK_TLS: EXPIRED"
elif printf '%s\n' "$tls_out" | grep -Eqi 'self-signed|self signed|unknown authority|unable to get local issuer'; then
  log "CHECK_TLS: UNTRUSTED"
elif printf '%s\n' "$tls_out" | grep -Eqi 'could not resolve host'; then
  log "CHECK_TLS: DNS_FAIL"
elif printf '%s\n' "$tls_out" | grep -Eqi 'connection refused|connection timed out|could not connect'; then
  log "CHECK_TLS: CONNECT_FAIL"
else
  log "CHECK_TLS: OTHER"
fi

# --- 2. Host-side Caddy/edge diagnostics ------------------------------------
# The remote script is uploaded to a file on the host and executed with `ssh -n`
# instead of `ssh ... bash -s <<'REMOTE'`. With stdin piping, `dc exec -T edge`
# inherits and consumes the same stdin, silently truncating the rest of the
# diagnostic script before certificates/logs are ever collected.
echo
echo "--- 2. Host edge / Caddy diagnostics ---"
if [ -z "$HOST" ] || [ -z "$USER" ] || [ -z "$DIR" ] || [ ! -f "$KEY_FILE" ]; then
  log "HOST_DIAG: SKIPPED (missing HOST/USER/DIR secret or key file)"
else
  remote_script="/tmp/gnet-tls-diagnose.$$.sh"
  ssh_opts=(-i "$KEY_FILE" -o ConnectTimeout=15 -o ServerAliveInterval=15 \
    -o ServerAliveCountMax=3 -o BatchMode=yes -o StrictHostKeyChecking=no \
    -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR)

  upload_out="$(timeout 120 ssh "${ssh_opts[@]}" "${USER}@${HOST}" \
    "cat > '${remote_script}'" <<'REMOTE' 2>&1
set +e
REMOTE_DIR="${REMOTE_DIR:-}"
REMOTE_DOMAIN="${REMOTE_DOMAIN:-}"
cd "$REMOTE_DIR" || { echo "HOST_CD: FAIL (${REMOTE_DIR})"; exit 1; }
echo "HOST_CD: OK (${REMOTE_DIR})"
dc() { docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.hub.yml --profile edge "$@" </dev/null; }

echo '=== host disk / compose ps ==='
df -h / 2>&1 | head -n 3
dc ps -a --format 'table {{.Name}}\t{{.Status}}' 2>&1 | grep -E 'NAME|edge|api-gateway|identity|frontend-spa' || true

echo '=== edge container state / restarts ==='
edge_id="$(dc ps -q edge 2>/dev/null)"
if [ -z "$edge_id" ]; then
  echo 'HOST_EDGE_STATE: missing'
else
  state="$(docker inspect --format '{{.State.Status}}' "$edge_id" 2>/dev/null </dev/null)"
  echo "HOST_EDGE_STATE: ${state:-unknown}"
  docker inspect --format 'name={{.Name}} state={{.State.Status}} restarts={{.RestartCount}} exit={{.State.ExitCode}}' "$edge_id" 2>&1 </dev/null || true
fi

echo '=== edge env (non-secret keys only) ==='
edge_env="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$edge_id" 2>/dev/null </dev/null \
  | grep -E '^(ACME_EMAIL|APP_DOMAIN|ACME_CA)=' || true)"
printf '%s\n' "$edge_env"
if printf '%s\n' "$edge_env" | grep -q '^ACME_EMAIL='; then
  printf '%s\n' "$edge_env" | grep '^ACME_EMAIL=' | sed 's/^ACME_EMAIL=/HOST_ACME_EMAIL: /'
else
  echo 'HOST_ACME_EMAIL: MISSING'
fi

echo '=== caddy adapt (syntax check) ==='
if dc exec -T edge caddy adapt --config /etc/caddy/Caddyfile --pretty >/dev/null 2>&1; then
  echo 'HOST_CADDY_ADAPT: OK'
else
  echo 'HOST_CADDY_ADAPT: FAIL'
  dc exec -T edge caddy adapt --config /etc/caddy/Caddyfile --pretty 2>&1 | tail -n 30 || true
fi
dc exec -T edge caddy adapt --config /etc/caddy/Caddyfile --pretty 2>&1 \
  | grep -Ei -A 4 -B 2 'on_demand|ask|email|automation|issuer' | head -n 60 || true

echo '=== caddy certificates ==='
dc exec -T edge sh -c 'wget -qO- -T 5 http://localhost:2019/config/apps/tls/certificates 2>/dev/null || curl -sS --max-time 5 http://localhost:2019/config/apps/tls/certificates 2>/dev/null || caddy list-certificates 2>&1' 2>&1 | head -n 80 || true

echo '=== ask from inside edge container ==='
ask_out="$(dc exec -T edge sh -c 'wget -qO- -T 10 "http://api-gateway:8081/api/public/domain-tls-ask?domain=$1" 2>/dev/null' _ "${REMOTE_DOMAIN}" 2>&1 || true)"
echo "HOST_INTERNAL_ASK_BODY: ${ask_out:-<empty>}"
if printf '%s' "$ask_out" | grep -q '"allow":true'; then
  echo 'HOST_INTERNAL_ASK: PASS'
elif [ -z "$ask_out" ]; then
  echo 'HOST_INTERNAL_ASK: UNREACHABLE'
else
  echo 'HOST_INTERNAL_ASK: DENIED_OR_ERROR'
fi

echo '=== host HTTP-01 challenge path ==='
curl -sS -o /dev/null -w 'host http://%s/.well-known/acme-challenge/probe -> %{http_code}\n' \
  "http://${REMOTE_DOMAIN}/.well-known/acme-challenge/deploy-probe" --max-time 8 2>&1 || true
probe_body="$(curl -sS --max-time 8 "http://${REMOTE_DOMAIN}/.well-known/acme-challenge/deploy-probe" 2>/dev/null | head -c 120 | tr '\n' ' ' || true)"
echo "HOST_HTTP01_BODY: ${probe_body:-<empty>}"

echo '=== listeners on 80/443 ==='
(ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | grep -E ':80 |:443 ' || true

echo '=== Caddy storage (certs and ACME account contacts) ==='
dc exec -T edge sh -c 'ls -la /data/caddy/certificates/ 2>&1; find /data/caddy/certificates -maxdepth 3 -type f 2>/dev/null | head -n 30' || true
contacts="$(dc exec -T edge sh -c 'grep -rhoE "mailto:[^\"[:space:]]+" /data/caddy/acme 2>/dev/null | sort -u | head -n 10' || true)"
if [ -n "$contacts" ]; then
  echo "HOST_ACME_CONTACTS: $(printf '%s' "$contacts" | tr '\n' ' ')"
fi

echo '=== decisive Caddy/ACME error lines ==='
dc logs --no-color --tail=1000 edge 2>&1 \
  | grep -Ei 'could not get certificate from issuer|will retry|certificate not allowed by permission module|non-2xx status code|urn:ietf:params:acme:error|challenge failed|solving challenges|invalid contact|too many|rate.limit|Retry-After|obtaining new certificate|certificate obtained successfully|loading newly-obtained certificate|decoding certificate metadata|no matching certificate to load|no information found to solve challenge|JWS verification|checking http://' \
  | tail -n 40 || true

# Auto-repair: corrupted CertMagic metadata blocks issuance/loading forever
# until the broken cert artifacts are quarantined.
if [ -n "$REMOTE_DOMAIN" ] && dc logs --no-color --tail=400 edge 2>&1 | grep -Eqi 'decoding certificate metadata|no matching certificate to load for .*: decoding certificate metadata'; then
  echo "=== auto-repair: corrupted cert metadata detected for ${REMOTE_DOMAIN} ==="
  repair_ts="$(date +%s)"
  quarantined=0
  while IFS= read -r certpath; do
    [ -n "$certpath" ] || continue
    case "$certpath" in *.corrupt-*) continue ;; esac
    if dc exec -T edge mv "$certpath" "${certpath}.corrupt-${repair_ts}" 2>&1; then
      echo "quarantined $certpath"
      quarantined=1
    fi
  done < <(dc exec -T edge find /data/caddy/certificates -mindepth 2 -maxdepth 4 \( -type d -name "$REMOTE_DOMAIN" -o -type f -name "${REMOTE_DOMAIN}*" \) 2>/dev/null || true)
  if [ "$quarantined" -eq 0 ]; then
    echo "no cert path matched for quarantine; listing /data/caddy/certificates"
    dc exec -T edge find /data/caddy/certificates -maxdepth 4 2>&1 | head -n 80 || true
  else
    dc restart edge 2>&1 || true
    echo 'edge restarted after cert-metadata quarantine'
    sleep 5
    dc exec -T edge wget -qO- -T 10 "http://api-gateway:8081/api/public/domain-tls-ask?domain=${REMOTE_DOMAIN}" 2>&1 || true
    echo
    echo '=== edge logs after cert-metadata repair (tail 80) ==='
    dc logs --no-color --tail=80 edge 2>&1 || true
  fi
fi

echo '=== edge logs (tail 250) ==='
dc logs --no-color --tail=250 edge 2>&1 || true

echo 'HOST_DIAG: COMPLETE'
REMOTE
  )"
  upload_rc=$?
  if [ "$upload_rc" -ne 0 ]; then
    log "HOST_DIAG: UPLOAD_FAILED (rc=${upload_rc}) ${upload_out:-}"
  else
    ssh_out="$(timeout 180 ssh -n "${ssh_opts[@]}" "${USER}@${HOST}" \
      "REMOTE_DIR=$(sq_escape "$DIR") REMOTE_DOMAIN=$(sq_escape "$host_only") bash '${remote_script}'; rc=\$?; rm -f '${remote_script}'; exit \$rc" 2>&1 || true)"
    printf '%s\n' "$ssh_out" >> "$report"
    printf '%s\n' "$ssh_out"
    if ! marker 'HOST_DIAG: COMPLETE'; then
      log "HOST_DIAG: INCOMPLETE (remote script did not finish)"
    fi
  fi
fi
fi

# --- 3. Verdict -------------------------------------------------------------
echo
echo "================= ROOT CAUSE VERDICT ================="
verdict=""
explain=""
evidence="$(evidence_line 'could not get certificate from issuer|urn:ietf:params:acme:error|certificate not allowed by permission module|non-2xx status code|challenge failed|JWS verification|invalid contact|too many|loading newly-obtained certificate|decoding certificate metadata|no matching certificate to load|HOST_INTERNAL_ASK_BODY:.*allow.:false|CHECK_ASK_PUBLIC: [45][0-9][0-9].*allow.:false')"

if marker 'HOST_CD: FAIL'; then
  verdict="Remote deploy directory is wrong or LIGHTSAIL_DEPLOY_DIR has stray whitespace/newlines"
  explain="Normalize LIGHTSAIL_DEPLOY_DIR; the diagnostic could not cd into the compose directory."
elif has 'Permission denied \(publickey\)|Authentication failed|Load key'; then
  verdict="SSH authentication failed (key/user secret mismatch)"
  explain="LIGHTSAIL_SSH_USER or the Lightsail SSH key no longer matches the instance."
elif marker 'HOST_DIAG: UPLOAD_FAILED' || marker 'HOST_DIAG: INCOMPLETE'; then
  verdict="Host diagnostic script failed to upload or finish"
  explain="SSH/remote shell problem or container command consumed stdin; inspect the lines above."
elif marker 'HOST_DIAG: SKIPPED'; then
  verdict="Host diagnostics unavailable (missing SSH secret or key file)"
  explain="Set LIGHTSAIL_HOSTNAME, LIGHTSAIL_SSH_USER, LIGHTSAIL_DEPLOY_DIR and LIGHTSAIL_SSH_KEY; use the runner-side evidence above."
elif marker 'CHECK_TCP_22: FAIL' && marker 'CHECK_TCP_80: FAIL' && marker 'CHECK_TCP_443: FAIL'; then
  verdict="Instance is offline or LIGHTSAIL_HOSTNAME points to the wrong IP"
  explain="All ports (22/80/443) are unreachable; check Lightsail state, payment status, and static IP."
elif marker 'CHECK_DNS: FAIL' || marker 'CHECK_TLS: DNS_FAIL'; then
  verdict="DNS resolution failed for the public hostname"
  explain="Point the domain A/AAAA record at the Lightsail static IP."
elif marker 'CHECK_TCP_22: FAIL'; then
  verdict="SSH port 22 unreachable (host Caddy diagnostics unavailable)"
  explain="Check the Lightsail firewall allows 22 from the Actions runner; HTTP/TLS evidence above still applies."
elif has '^HOST_EDGE_STATE: (exited|restarting|missing)'; then
  verdict="Edge container is exited, restarting, or missing"
  explain="Inspect dc logs edge and the compose config/image for the crash cause."
elif marker 'HOST_CADDY_ADAPT: FAIL'; then
  verdict="Caddyfile failed to adapt (configuration syntax error)"
  explain="Fix docker/edge/Caddyfile; the caddy adapt output above pinpoints the directive."
elif marker 'HOST_INTERNAL_ASK: UNREACHABLE' || has 'checking http://api-gateway:8081'; then
  verdict="Caddy cannot reach the internal ask endpoint (api-gateway:8081)"
  explain="Check edge/api-gateway/identity containers are running on the same compose network."
elif marker 'HOST_INTERNAL_ASK: DENIED_OR_ERROR' && has 'certificate not allowed by permission module|non-2xx status code'; then
  verdict="Caddy on-demand TLS permission denied by the internal ask endpoint"
  explain="Identity domainTlsAsk denied the requested domain; inspect HOST_INTERNAL_ASK_BODY and check APP_DOMAIN/APP_URL/PLATFORM_HOSTS in identity .env."
elif marker 'HOST_INTERNAL_ASK: DENIED_OR_ERROR'; then
  verdict="Internal ask endpoint returned an error (see HOST_INTERNAL_ASK_BODY)"
  explain="Check identity health and postgres connectivity from the api-gateway/identity containers."
elif marker 'CHECK_ASK_PUBLIC: 404' || has '"allow":false'; then
  verdict="Caddy on-demand TLS permission denied by domain-tls-ask (public endpoint)"
  explain="Identity domainTlsAsk did not authorize ${host_only}. Check APP_URL/APP_DOMAIN/PLATFORM_HOSTS in identity .env."
elif marker 'CHECK_ASK_PUBLIC: 5' || has 'domain-tls-ask failed'; then
  verdict="domain-tls-ask endpoint is failing (HTTP 5xx)"
  explain="Check identity logs and postgres; the ask endpoint must return HTTP 200 quickly."
elif marker 'HOST_ACME_EMAIL: MISSING' || has '^HOST_ACME_EMAIL: ops@localhost|^HOST_ACME_EMAIL: $'; then
  verdict="Invalid or missing ACME_EMAIL (Let's Encrypt rejects ops@localhost)"
  explain="Set ACME_EMAIL to a real deliverable address in .env and restart edge."
elif has 'HOST_ACME_CONTACTS:.*mailto:ops@localhost'; then
  verdict="Stale ACME account with invalid contact (ops@localhost) in sms_caddy_data"
  explain="Remove the stale account JSON under /data/caddy/acme/acme-v02.api.letsencrypt.org-directory/users/ and restart edge so Caddy registers with the repaired ACME_EMAIL."
elif has 'too many certificates|rate limit|too many failed authorizations|Retry-After|urn:ietf:params:acme:error:rateLimited'; then
  verdict="Let's Encrypt ACME rate limit hit"
  explain="Wait out the Retry-After window; avoid repeated issuance attempts (Caddy retries with exponential backoff)."
elif has 'invalid contact|invalidContact|JWS verification error|urn:ietf:params:acme:error:malformed'; then
  verdict="ACME account/contact rejected by the CA"
  explain="Fix ACME_EMAIL and regenerate Caddy's ACME account in the sms_caddy_data volume."
elif has 'decoding certificate metadata|no matching certificate to load|invalid character .* after top-level value'; then
  verdict="Caddy cert metadata is corrupted in sms_caddy_data (blocks certificate load/issuance)"
  explain="Quarantine the broken certificate files for ${host_only} under /data/caddy/certificates in the caddy_data volume, restart edge, and let Caddy re-obtain a fresh cert."
elif has 'urn:ietf:params:acme:error:(connection|unauthorized|dns)|challenge failed|incorrect TXT|no valid A records|solving challenges.*timed out|timeout.*acme'; then
  verdict="ACME challenge failed (CA cannot validate the domain on port 80/443)"
  explain="Verify port 80/443 are publicly reachable and Caddy serves /.well-known/acme-challenge/ or TLS-ALPN-01."
elif marker 'CHECK_TLS: INTERNAL_ERROR' || has 'TLS alert, internal error'; then
  verdict="Caddy aborted the TLS handshake before presenting any certificate"
  explain="Caddy's on-demand certificate load/issuance failed; the EVIDENCE line above (or decisive Caddy/ACME error lines) gives the exact reason."
elif marker 'CHECK_TLS: EXPIRED' || marker 'CHECK_TLS: UNTRUSTED' || has 'certificate has expired|self-signed|unknown authority'; then
  verdict="Certificate served but expired or untrusted"
  explain="Let Caddy renew the cert or replace it with a valid Let's Encrypt certificate."
elif marker 'CHECK_TCP_80: FAIL'; then
  verdict="Port 80 is unreachable (blocks ACME HTTP-01 issuance)"
  explain="Open inbound port 80 on the Lightsail firewall."
elif marker 'CHECK_TCP_443: FAIL'; then
  verdict="Port 443 is unreachable"
  explain="Open inbound port 443 on the Lightsail firewall."
else
  verdict="No single hard failure matched; likely first-issuance timing or transient ACME outage"
  explain="Re-run after a short wait; the decisive Caddy/ACME error lines above show the last events."
fi

log "VERDICT: ${verdict}"
log "ACTION:  ${explain}"
if [ -n "$evidence" ]; then
  log "EVIDENCE: ${evidence}"
fi
log "======================================================"
exit 0
