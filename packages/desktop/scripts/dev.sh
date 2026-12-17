#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$DESKTOP_DIR/../.." && pwd)"

source "$ROOT_DIR/scripts/dev-home.sh"

export PATH="$ROOT_DIR/node_modules/.bin:$PATH"
DEV_ROOT="${PASEO_DEV_ROOT:-$(default_dev_paseo_root)}"
export PASEO_DEV_ROOT="$DEV_ROOT"
export PASEO_DESKTOP_DEV_MODE="${PASEO_DESKTOP_DEV_MODE:-local}"
unset PASEO_DEV_SEED_HOME PASEO_DEV_RESET_HOME PASEO_DEV_DAEMON_ENDPOINT
case "$PASEO_DESKTOP_DEV_MODE" in
  local)
    export PASEO_HOME="$DEV_ROOT/.dev/desktop-client-home"
    export PASEO_LISTEN=127.0.0.1:6767
    ;;
  test)
    export PASEO_HOME="$DEV_ROOT/.dev/desktop-test-home"
    export PASEO_LISTEN=127.0.0.1:6768
    export PASEO_DESKTOP_TEST_USER_HOME="$PASEO_HOME/fixture-user"
    mkdir -p "$PASEO_DESKTOP_TEST_USER_HOME"
    export PASEO_DEV_MANAGED_HOME=1 PASEO_RELAY_ENABLED=0 PASEO_SERVICE_PROXY_ENABLED=0
    configure_dev_paseo_home
    node -e '
      const fs = require("node:fs");
      const file = process.argv[1];
      const config = JSON.parse(fs.readFileSync(file, "utf8"));
      config.daemon.relay = { enabled: false };
      config.worktrees = { ...config.worktrees, root: "worktrees" };
      fs.writeFileSync(file, JSON.stringify(config, null, 2));
    ' "$PASEO_HOME/config.json"
    ;;
  *)
    echo "PASEO_DESKTOP_DEV_MODE must be local or test" >&2
    exit 1
    ;;
esac
export PASEO_DEV_RUNTIME_FALLBACK_ROOT="$DEV_ROOT"
DEV_RUNTIME="$(node "$SCRIPT_DIR/dev-runtime.mjs")"
export PASEO_ELECTRON_FLAGS="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).electronFlags)' "$DEV_RUNTIME")"
export PASEO_ELECTRON_USER_DATA_DIR="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).userDataDir)' "$DEV_RUNTIME")"
unset PASEO_DEV_RUNTIME_FALLBACK_ROOT
mkdir -p "$PASEO_ELECTRON_USER_DATA_DIR"

if [ -z "${EXPO_PORT:-}" ]; then
  EXPO_PORT=$(NO_COLOR=1 FORCE_COLOR=0 "$ROOT_DIR/node_modules/.bin/get-port" 8082 8083 8084 8085 8086 8087 8088 8089)
fi
export EXPO_PORT
export EXPO_DEV_URL="http://localhost:${EXPO_PORT}"

DAEMON_ENDPOINT="$(resolve_dev_daemon_endpoint)"
export PASEO_DAEMON_ENDPOINT="$DAEMON_ENDPOINT"

export PASEO_CORS_ORIGINS="${PASEO_CORS_ORIGINS:-*}"

npm --prefix "$DESKTOP_DIR" run build:main

echo "══════════════════════════════════════════════════════"
echo "  Paseo Desktop Dev"
echo "══════════════════════════════════════════════════════"
echo "  Metro:      ${EXPO_DEV_URL}"
echo "  Daemon:     ${PASEO_LISTEN}"
echo "  Home:       ${PASEO_HOME}"
echo "  userData:   ${PASEO_ELECTRON_USER_DATA_DIR}"
echo "══════════════════════════════════════════════════════"

exec node "$SCRIPT_DIR/dev-runner.mjs"
