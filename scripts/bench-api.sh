#!/usr/bin/env bash
# C7 (audit S-8, PRD §12) — API latency benchmark for the project-creation
# performance target.
#
# Measures real HTTP wall-clock latency against a RUNNING SpikeClip API (dev,
# staging or production) through the same Better Auth + throttler guards real
# traffic sees. Nothing is mocked and no app code changes to run it.
#
# Usage: scripts/bench-api.sh
#
#   BASE_URL             API origin               (default: http://127.0.0.1:3001)
#   BENCH_ITERATIONS     timed requests/endpoint  (default: 30, min 5)
#   BENCH_ORIGIN         Origin header            (default: http://localhost:3000)
#   BENCH_EMAIL          bench account, reused across runs
#                        (default: bench@spikeclip.test)
#   BENCH_PASSWORD       bench account password   (default: bench-password-1)
#   BENCH_SESSION_COOKIE use this Cookie value as-is; skips sign-up/sign-in
#
# Endpoints measured:
#   GET  /api/health    unauthenticated baseline
#   GET  /api/projects  authenticated read
#   POST /api/projects  authenticated create  ← PRD §12 target: p95 < 500 ms
#
# Notes:
# - The API has a global 100 req/min/IP throttle. The default run costs
#   ~96 requests before cleanup; cleanup DELETEs that trip 429 wait out the
#   window (61 s) and retry once. Raising BENCH_ITERATIONS past ~30 will
#   start throttling the timed phase itself.
# - Created projects are deleted afterwards; the bench account stays so
#   reruns sign in instead of signing up.
# - Every run needs a fresh minute for the throttle window if the previous
#   run just finished; the script does not track global window state.
#
# Output: a markdown table (p50 / p95 / max in ms) on stdout.
set -euo pipefail

die() { echo "bench-api: $*" >&2; exit "${2:-64}"; }

BASE_URL="${BASE_URL:-http://127.0.0.1:3001}"
N="${BENCH_ITERATIONS:-30}"
ORIGIN="${BENCH_ORIGIN:-http://localhost:3000}"
EMAIL="${BENCH_EMAIL:-bench@spikeclip.test}"
PASSWORD="${BENCH_PASSWORD:-bench-password-1}"
COOKIE="${BENCH_SESSION_COOKIE:-}"

command -v curl >/dev/null 2>&1 || die "curl is required"
[[ "$N" =~ ^[0-9]+$ ]] && [ "$N" -ge 5 ] || die "BENCH_ITERATIONS must be an integer >= 5 (got: $N)"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
IDS="$TMP/ids"
: > "$IDS"
RUNID="$(date -u +%Y%m%d%H%M%S)"
ROWFILE="$TMP/rows"

curl_code_time() {
  # $1 = extra curl args…; prints "<http_code> <time_total_s>", never fails.
  local res
  res=$(curl -s --max-time 30 -o "$TMP/resp" -w '%{http_code} %{time_total}' "$@") || res="000 0"
  printf '%s' "$res"
}

# ── Preflight ──────────────────────────────────────────────────────────────
res=$(curl_code_time "$BASE_URL/api/health")
[ "${res%% *}" = "200" ] || die "API not reachable or unhealthy at $BASE_URL/api/health (code ${res%% *}) — start it first (pnpm dev)"

# ── Auth: a real Better Auth session, exactly like the e2e helper ─────────
if [ -z "$COOKIE" ]; then
  echo "auth: signing in $EMAIL …"
  hdrs="$TMP/hdrs"
  code=$(curl -s --max-time 30 -D "$hdrs" -o "$TMP/signup" -w '%{http_code}' \
    -X POST "$BASE_URL/api/auth/sign-up/email" \
    -H "Content-Type: application/json" -H "Origin: $ORIGIN" \
    --data "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"$EMAIL\"}") || code=000
  if [ "$code" != "200" ]; then
    signup_code="$code"
    code=$(curl -s --max-time 30 -D "$hdrs" -o "$TMP/signin" -w '%{http_code}' \
      -X POST "$BASE_URL/api/auth/sign-in/email" \
      -H "Content-Type: application/json" -H "Origin: $ORIGIN" \
      --data "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}") || code=000
    [ "$code" = "200" ] || die "auth failed (sign-up $signup_code, sign-in $code): $(head -c 200 "$TMP/signin" 2>/dev/null || true) — is the API at $BASE_URL up, and email verification off (no RESEND_API_KEY)? Or set BENCH_SESSION_COOKIE."
  fi
  COOKIE=$(grep -i '^set-cookie: *better-auth\.session_token=' "$hdrs" | head -1 \
    | sed 's/^[Ss]et-[Cc]ookie: *//' | cut -d';' -f1)
  [ -n "$COOKIE" ] || die "no better-auth.session_token cookie in auth response: $(head -c 200 "$TMP/signup" 2>/dev/null || true)"
fi

# ── Measurement ────────────────────────────────────────────────────────────
# bench <label> <method> <path> [json-template with {i} placeholder]
bench() {
  local label="$1" method="$2" path="$3" data="${4:-}"
  local file times i res code t non2xx=0 payload
  file=$(printf '%s' "$label" | tr -c 'A-Za-z0-9' '_')
  times="$TMP/t_$file"

  # Warm-up (connection pool, JIT): 2 untimed requests per endpoint.
  for i in 1 2; do
    payload="${data//\{i\}/$i}"
    if [ "$method" = "GET" ]; then
      curl -s --max-time 30 -o /dev/null -H "Cookie: $COOKIE" -H "Origin: $ORIGIN" "$BASE_URL$path" || true
    else
      curl -s --max-time 30 -o /dev/null -X POST -H "Content-Type: application/json" \
        -H "Cookie: $COOKIE" -H "Origin: $ORIGIN" --data "$payload" "$BASE_URL$path" || true
    fi
  done

  : > "$times"
  for i in $(seq 1 "$N"); do
    payload="${data//\{i\}/$i}"
    if [ "$method" = "GET" ]; then
      res=$(curl_code_time -H "Cookie: $COOKIE" -H "Origin: $ORIGIN" "$BASE_URL$path")
    else
      res=$(curl_code_time -X POST -H "Content-Type: application/json" \
        -H "Cookie: $COOKIE" -H "Origin: $ORIGIN" --data "$payload" "$BASE_URL$path")
      code="${res%% *}"
      if [ "$code" = "201" ] || [ "$code" = "200" ]; then
        grep -o '"id": *"[^"]*"' "$TMP/resp" | head -1 | sed 's/.*"id": *"\([^"]*\)".*/\1/' >> "$IDS"
      fi
    fi
    code="${res%% *}"; t="${res##* }"
    case "$code" in 2??|3??) ;; *) non2xx=$((non2xx + 1)) ;; esac
    echo "$t" >> "$times"
  done

  sort -n "$times" > "$times.s"
  local stats
  stats=$(awk '
    { v[NR] = $1 }
    END {
      n = NR
      i50 = int(0.5 * n); if (i50 < 0.5 * n) i50++
      i95 = int(0.95 * n); if (i95 < 0.95 * n) i95++
      if (i50 < 1) i50 = 1
      if (i95 < 1) i95 = 1
      printf "%.1f | %.1f | %.1f", v[i50] * 1000, v[i95] * 1000, v[n] * 1000
    }' "$times.s")
  printf '| %s | %d | %s | %d |\n' "$label" "$N" "$stats" "$non2xx" >> "$ROWFILE"
}

echo "measuring $N timed requests per endpoint against $BASE_URL …"
: > "$ROWFILE"
bench "GET /api/health" GET "/api/health"
bench "GET /api/projects" GET "/api/projects"
bench "POST /api/projects" POST "/api/projects" "{\"name\":\"bench-$RUNID-{i}\"}"

# ── Cleanup: delete every project the bench created ───────────────────────
deleted=0
throttled=0
while IFS= read -r id; do
  [ -n "$id" ] || continue
  res=$(curl_code_time -X DELETE -H "Cookie: $COOKIE" -H "Origin: $ORIGIN" "$BASE_URL/api/projects/$id")
  code="${res%% *}"
  if [ "$code" = "429" ]; then
    throttled=$((throttled + 1))
    echo "  throttle window hit during cleanup — waiting 61 s …"
    sleep 61
    res=$(curl_code_time -X DELETE -H "Cookie: $COOKIE" -H "Origin: $ORIGIN" "$BASE_URL/api/projects/$id")
    code="${res%% *}"
  fi
  case "$code" in 200|204|404) deleted=$((deleted + 1)) ;; esac
done < "$IDS"
total_ids=$(grep -c . "$IDS" || true)

# ── Report ─────────────────────────────────────────────────────────────────
created=$(grep -c . "$IDS" || true)
cat <<EOF

SpikeClip API latency benchmark — $(date -u +%Y-%m-%dT%H:%M:%SZ)
base=$BASE_URL  iterations=$N timed (+2 warm-up per endpoint)

| Endpoint | p50 (ms) | p95 (ms) | max (ms) | non-2xx |
|---|---:|---:|---:|---:|
$(cat "$ROWFILE")

- PRD §12 target: project-creation **p95 < 500 ms** (excluding external provider calls — \`POST /api/projects\` makes none).
- cleanup: $deleted/$total_ids created projects removed$([ "$throttled" -gt 0 ] && echo " ($throttled needed a throttle-window retry)")
EOF
if [ "$deleted" != "$total_ids" ]; then
  echo "WARNING: $((total_ids - deleted)) projects remain — delete them manually (GET /api/projects)." >&2
fi
