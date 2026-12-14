#!/usr/bin/env bash
set -euo pipefail

if [ "${EUID:-$(id -u)}" -eq 0 ]; then
  echo "Jangan jalankan setup.sh sebagai root. Jalankan sebagai user biasa (pakai sudo hanya saat diminta)." >&2
  exit 1
fi

RUN_USER="${RUN_USER:-$(id -un)}"
if [ "$RUN_USER" = "root" ]; then
  echo "RUN_USER tidak boleh root." >&2
  exit 1
fi

DB_NAME="${DB_NAME:-notes_app}"
DB_USER="${DB_USER:-notes_app}"
PASSWORD="${PASSWORD:-notes_app}"
PORT="${PORT:-3000}"
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
SUDO="sudo"

if ! id "$RUN_USER" >/dev/null 2>&1; then
  $SUDO useradd -m -s /bin/bash "$RUN_USER"
fi
RUN_GROUP="$(id -gn "$RUN_USER")"

if ! command -v psql >/dev/null 2>&1; then
  $SUDO apt-get update
  $SUDO apt-get install -y postgresql postgresql-contrib
fi

$SUDO systemctl enable --now postgresql 2>/dev/null || $SUDO service postgresql start

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  if ! command -v curl >/dev/null 2>&1; then
    $SUDO apt-get update && $SUDO apt-get install -y curl
  fi
  curl -fsSL https://deb.nodesource.com/setup_20.x | $SUDO -E bash -
  $SUDO apt-get install -y nodejs
fi

$SUDO -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE ${DB_USER} WITH LOGIN PASSWORD '${PASSWORD}';
  END IF;
END \$\$;
SQL

$SUDO -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'" | grep -q 1 \
  || $SUDO -u postgres createdb -O "${DB_USER}" "${DB_NAME}"

cd "$APP_DIR"
NODE_BIN="$(command -v node)"
NPM_BIN="$(command -v npm)"
if [[ "$NPM_BIN" == /mnt/* ]]; then
  NPM_CLI="$(dirname "$NPM_BIN")/node_modules/npm/bin/npm-cli.js"
  "$NODE_BIN" "$NPM_CLI" install --cache /tmp/npm-cache-wsl --no-audit --no-fund
else
  npm ci --no-audit --no-fund || npm install --no-audit --no-fund
fi
"$NODE_BIN" "${APP_DIR}/node_modules/next/dist/bin/next" build

DATABASE_URL="postgres://${DB_USER}:${PASSWORD}@127.0.0.1:5432/${DB_NAME}"

if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
  $SUDO systemctl stop notes-app 2>/dev/null || true
  [ "$RUN_USER" != "$(id -un)" ] && $SUDO chown -R "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}/.next" "${APP_DIR}/data" 2>/dev/null || true
  $SUDO tee /etc/systemd/system/notes-app.service >/dev/null <<EOF
[Unit]
Description=Notes App (Next.js 16 + PostgreSQL)
After=network.target postgresql.service

[Service]
Type=simple
User=${RUN_USER}
Group=${RUN_GROUP}
WorkingDirectory=${APP_DIR}
Environment=PORT=${PORT}
Environment=DATABASE_URL=${DATABASE_URL}
ExecStart=${NODE_BIN} ${APP_DIR}/node_modules/next/dist/bin/next start -H 0.0.0.0 -p ${PORT}
Restart=always

[Install]
WantedBy=multi-user.target
EOF
  $SUDO systemctl daemon-reload
  $SUDO systemctl enable --now notes-app
  $SUDO systemctl restart notes-app
else
  $SUDO pkill -f "${APP_DIR}/node_modules/next/dist/bin/next" || true
  PORT="$PORT" DATABASE_URL="$DATABASE_URL" nohup setsid "$NODE_BIN" "${APP_DIR}/node_modules/next/dist/bin/next" start -H 0.0.0.0 -p "$PORT" > /tmp/notes-app.log 2>&1 < /dev/null &
fi

for _ in $(seq 1 10); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/notes" >/dev/null 2>&1; then
    echo "notes-app ready at http://0.0.0.0:${PORT}"
    exit 0
  fi
  sleep 1
done

echo "notes-app failed to start on port ${PORT}" >&2
exit 1
