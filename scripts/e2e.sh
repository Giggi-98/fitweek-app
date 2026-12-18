#!/usr/bin/env bash
# Test end-to-end con Chromium headless (Playwright) su un container usa-e-getta:
# DB temporaneo, porta solo su 127.0.0.1, nessun dato reale. Uso: scripts/e2e.sh
set -euo pipefail
cd "$(dirname "$0")/.."
TOOLS="${E2E_TOOLS:-$HOME/.cache/fitweek-e2e}"   # playwright + browser, fuori dal repo
PORT="${E2E_PORT:-18088}"
NAME="fitweek-e2e-$$"
export E2E_PASSWORD="e2e-$(openssl rand -hex 8)"
export E2E_URL="http://127.0.0.1:$PORT"
# Schermate: sempre la stessa cartella, svuotata a ogni giro (prima ogni giro ne lasciava una nuova in /tmp)
if [[ -z "${E2E_SHOTS:-}" ]]; then export E2E_SHOTS=/tmp/fitweek-e2e-shots; rm -rf -- "$E2E_SHOTS"; fi # una cartella scelta da chi lancia non si svuota
mkdir -p "$E2E_SHOTS"
export PLAYWRIGHT_BROWSERS_PATH="$TOOLS/browsers"

if [[ ! -d "$TOOLS/node_modules/playwright" ]]; then
  mkdir -p "$TOOLS" && (cd "$TOOLS" && npm init -y >/dev/null && npm i -s playwright@1.49.1 >/dev/null)
  (cd "$TOOLS" && npx playwright install chromium >/dev/null)
fi
docker build -q -t fitweek:test . >/dev/null
docker image prune -f --filter label=app.fitweek.image=fitweek >/dev/null # solo le immagini FitWeek rimaste senza nome
# App autonoma: le sue pagine sono servite da un'altra origine (come nell'APK), con un piccolo server statico.
APP_PORT="${E2E_APP_PORT:-18090}"
export E2E_APP_URL="http://127.0.0.1:$APP_PORT"
BUNDLE="$(mktemp -d)"
scripts/bundle-www.sh "$BUNDLE" "$E2E_URL" >/dev/null
python3 -m http.server "$APP_PORT" --bind 127.0.0.1 --directory "$BUNDLE" >/dev/null 2>&1 &
STATIC_PID=$!
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true; kill "$STATIC_PID" 2>/dev/null || true; [[ -d "$BUNDLE" ]] && rm -rf -- "$BUNDLE"' EXIT
failed=0
# E2E_ONLY=native per un solo file, "nosrv pairing" per più file, core per il set essenziale (seduta, dati, sync)
CORE="screens workout logger localfirst nosrv pairing merge"
ONLY="${E2E_ONLY:-*}"; [[ "$ONLY" == core ]] && ONLY="$CORE"
set -f; NAMES=($ONLY); set +f   # "*" resta un modello, non i file della cartella
TESTS=(); for name in "${NAMES[@]}"; do TESTS+=(tests/e2e/$name.e2e.js); done
for test in "${TESTS[@]}"; do
  echo "== $test"
  docker rm -f "$NAME" >/dev/null 2>&1 || true   # container nuovo per ogni file: test indipendenti
  APK_MOUNT=(); [[ -f mobile/dist/fitweek-next.apk ]] && APK_MOUNT=(-v "$PWD/mobile/dist:/app/downloads:ro")
  docker run -d --rm --name "$NAME" -p "127.0.0.1:$PORT:8080" -e APP_PASSWORD="$E2E_PASSWORD" -e APP_ORIGINS="$E2E_APP_URL" "${APK_MOUNT[@]}" \
    -e SESSION_SECRET="$(openssl rand -hex 32)" -e DB_PATH=/tmp/e2e.sqlite fitweek:test >/dev/null
  for _ in $(seq 1 30); do curl -sf "$E2E_URL/api/health" >/dev/null && break; sleep 0.5; done
  # Il server di prova è un'installazione nuova: i test partono come una esistente (scheda del PDF, peso, sonno e
  # orologio attivi; D-052, D-058). ux.e2e.js prova anche l'installazione nuova.
  python3 scripts/e2e-features.py "$E2E_URL" "$E2E_PASSWORD"
  # La creazione del container cambia le interfacce di rete dell'host: Chromium annulla i caricamenti in corso
  # (net::ERR_NETWORK_CHANGED) e la pagina resta sul caricamento. Si aspetta che la rete si assesti.
  sleep 3
  if ! NODE_PATH="$TOOLS/node_modules" node "$test"; then
    failed=1
    echo "== log del server (ultime richieste):"; docker logs --tail 60 "$NAME" 2>&1 | grep -E '"path"|static/js|Traceback|Error' | tail -40 || true
  fi
done
echo "Screenshot: $E2E_SHOTS"
exit $failed
