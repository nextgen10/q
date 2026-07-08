#!/usr/bin/env bash
# ============================================================
#  Qualaris — Stop production services (graceful)
#  Reads PID files written by start.prod.sh and sends SIGTERM,
#  escalating to SIGKILL only if a process refuses to exit.
#  Falls back to port lookup if a PID file is missing.
# ============================================================
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$ROOT_DIR/logs"
BACKEND_PORT="${BACKEND_PORT:-8000}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"

GRN='\033[0;32m'; YEL='\033[1;33m'; RST='\033[0m'

stop_pid() {
  local name="$1" pid="$2"
  if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
    return 1
  fi
  kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 10); do
    kill -0 "$pid" 2>/dev/null || { echo -e "  ${GRN}✓ $name stopped (pid $pid)${RST}"; return 0; }
    sleep 1
  done
  echo -e "  ${YEL}! $name (pid $pid) did not exit; sending SIGKILL${RST}"
  kill -KILL "$pid" 2>/dev/null || true
  return 0
}

stop_service() {
  local name="$1" pidfile="$2" port="$3"
  if [ -f "$pidfile" ] && stop_pid "$name" "$(cat "$pidfile" 2>/dev/null)"; then
    rm -f "$pidfile"
    return
  fi
  rm -f "$pidfile" 2>/dev/null || true
  # Fallback: whatever is listening on the known port.
  local port_pids
  port_pids="$(lsof -ti :"$port" 2>/dev/null || true)"
  if [ -n "$port_pids" ]; then
    for p in $port_pids; do stop_pid "$name" "$p"; done
  else
    echo -e "  – $name was not running"
  fi
}

echo "Stopping Qualaris (production)..."
stop_service "Backend"  "$LOG_DIR/backend.pid"  "$BACKEND_PORT"
stop_service "Frontend" "$LOG_DIR/frontend.pid" "$FRONTEND_PORT"
echo "Done."
