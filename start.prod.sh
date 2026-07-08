#!/usr/bin/env bash
# ============================================================
#  Qualaris — Production startup
#  Backend : uvicorn with worker processes (NO --reload)
#  Frontend: next build + next start (NO dev server)
#
#  Configurable via environment:
#    WORKERS          backend uvicorn workers      (default: 2)
#    BACKEND_HOST     backend bind host            (default: 0.0.0.0)
#    BACKEND_PORT     backend port                 (default: 8000)
#    FRONTEND_PORT    frontend port                (default: 3000)
#    SKIP_BUILD=1     reuse existing .next build (skip `next build`)
#
#  Logs   -> logs/backend.log, logs/frontend.log
#  PIDs   -> logs/backend.pid, logs/frontend.pid
#  Stop with ./stop.prod.sh  (or Ctrl+C if run in the foreground)
# ============================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
LOG_DIR="$ROOT_DIR/logs"
mkdir -p "$LOG_DIR"

WORKERS="${WORKERS:-2}"
BACKEND_HOST="${BACKEND_HOST:-0.0.0.0}"
BACKEND_PORT="${BACKEND_PORT:-8000}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"

RED='\033[0;31m'; GRN='\033[0;32m'; YEL='\033[1;33m'; BLD='\033[1m'; RST='\033[0m'

echo -e "${BLD}Qualaris — Production start${RST}"

# ── Preconditions ───────────────────────────────────────────
[ -f "$BACKEND_DIR/main.py" ] || { echo -e "${RED}✗ backend/main.py not found${RST}"; exit 1; }
command -v npm >/dev/null 2>&1 || { echo -e "${RED}✗ npm not found (need Node.js >= 18)${RST}"; exit 1; }

# ── 1. Backend (uvicorn workers, no reload) ─────────────────
echo -e "${YEL}▶ Backend on :$BACKEND_PORT  (workers=$WORKERS)${RST}"
cd "$BACKEND_DIR"
if [ -f "$BACKEND_DIR/.venv/bin/activate" ]; then
  # shellcheck disable=SC1091
  source "$BACKEND_DIR/.venv/bin/activate"
elif [ -f "$ROOT_DIR/.venv/bin/activate" ]; then
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.venv/bin/activate"
fi

python3 -m uvicorn main:app \
  --host "$BACKEND_HOST" \
  --port "$BACKEND_PORT" \
  --workers "$WORKERS" \
  --log-level info \
  >> "$LOG_DIR/backend.log" 2>&1 &
BACKEND_PID=$!
echo "$BACKEND_PID" > "$LOG_DIR/backend.pid"
echo -e "   ${GRN}PID $BACKEND_PID → logs/backend.log${RST}"

# ── 2. Frontend (build once, then next start) ───────────────
cd "$ROOT_DIR"
if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo -e "${YEL}▶ Building frontend (next build)...${RST}"
  npm run build >> "$LOG_DIR/frontend-build.log" 2>&1 || {
    echo -e "${RED}✗ next build failed — see logs/frontend-build.log${RST}"
    kill "$BACKEND_PID" 2>/dev/null || true
    exit 1
  }
fi

echo -e "${YEL}▶ Frontend on :$FRONTEND_PORT  (next start)${RST}"
npm run start -- --port "$FRONTEND_PORT" >> "$LOG_DIR/frontend.log" 2>&1 &
FRONTEND_PID=$!
echo "$FRONTEND_PID" > "$LOG_DIR/frontend.pid"
echo -e "   ${GRN}PID $FRONTEND_PID → logs/frontend.log${RST}"

echo ""
echo -e "────────────────────────────────────────────────────────"
echo -e "  ${BLD}Qualaris is up:${RST}"
echo -e "  →  UI      ${GRN}http://localhost:$FRONTEND_PORT${RST}"
echo -e "  →  API     ${GRN}http://localhost:$BACKEND_PORT${RST}"
echo -e "  →  Health  ${GRN}http://localhost:$BACKEND_PORT/health${RST}"
echo -e "  Stop: ./stop.prod.sh   (or Ctrl+C if foreground)"
echo -e "────────────────────────────────────────────────────────"

# ── Graceful shutdown on Ctrl+C / TERM ──────────────────────
cleanup() {
  echo -e "\n${YEL}Stopping (graceful)...${RST}"
  kill -TERM "$BACKEND_PID" "$FRONTEND_PID" 2>/dev/null || true
  wait "$BACKEND_PID" "$FRONTEND_PID" 2>/dev/null || true
  rm -f "$LOG_DIR/backend.pid" "$LOG_DIR/frontend.pid"
  echo -e "${GRN}Stopped.${RST}"
  exit 0
}
trap cleanup INT TERM

wait "$BACKEND_PID" "$FRONTEND_PID"
