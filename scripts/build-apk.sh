#!/usr/bin/env bash
# Compila e firma l'APK Android di FitWeek in un container (nessuna installazione sull'host).
# Uso: scripts/build-apk.sh [URL_SERVER] [next|stable]   (predefiniti: http://192.168.222.200:8088, next)
#   next:   app autonoma con le pagine dentro l'APK (D-021): l'UNICA distribuita dalla 1.12.1 (D-038)
#                                                             → mobile/dist/fitweek-next.apk
#   stable: vecchio guscio che carica la webapp dal server, non più distribuito (resta compilabile)
#                                                             → mobile/dist/fitweek.apk
# Output servito dalla webapp in Impostazioni (con il relativo file .json): compilare in mobile/dist PUBBLICA l'APK.
# APK_OUT=cartella scrive altrove, per verificare una build senza pubblicarla.
# TEST_APP_ID=app.fitweek.test (con APK_OUT, mai in mobile/dist): APK di prova con un altro id, che si installa accanto
#   all'app vera senza toccarne i dati e non riceve né propone aggiornamenti (docs/COMPATIBILITY.md).
# La chiave di firma vive in /opt/fitweek-secrets (fuori dal repository): NON perderla, altrimenti
# gli aggiornamenti non si installano sopra la versione già presente sul telefono.
set -euo pipefail
cd "$(dirname "$0")/.."
APP_URL="${1:-http://192.168.222.200:8088}"
CHANNEL="${2:-next}"
[[ "$CHANNEL" == stable || "$CHANNEL" == next || "$CHANNEL" == public ]] || { echo "Canale non valido: $CHANNEL (stable|next|public)" >&2; exit 2; }
# public (P3.21, D-115): app pubblica app.adnixus, senza server proposto e con la sua chiave; esce in mobile/dist-public,
# che il server NON serve (si pubblica come release di GitHub). L'URL non entra nell'APK.
[[ "$CHANNEL" == public ]] && APP_URL=""
APP_VERSION="$(python3 -c 'import re;print(re.search(r"APP_VERSION = \"(.+?)\"", open("app/__init__.py").read()).group(1))')"
SECRETS=/opt/fitweek-secrets
CACHE="${HOME}/.cache/fitweek-android"
DEFAULT_OUT="$PWD/mobile/dist"; [[ "$CHANNEL" == public ]] && DEFAULT_OUT="$PWD/mobile/dist-public"
OUT="${APK_OUT:-$DEFAULT_OUT}"
TEST_APP_ID="${TEST_APP_ID:-}"
if [[ -n "$TEST_APP_ID" ]]; then
  [[ "$TEST_APP_ID" =~ ^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$ && "$TEST_APP_ID" != app.fitweek.personal* ]] || { echo "TEST_APP_ID non valido: $TEST_APP_ID" >&2; exit 2; }
  [[ -n "${APK_OUT:-}" && "$(realpath -m "$APK_OUT")" != "$(realpath -m mobile/dist)" ]] || { echo "Un APK di prova va in APK_OUT, mai in mobile/dist" >&2; exit 2; }
fi
IMAGE=fitweek-android-builder:2

[[ "$CHANNEL" == public || "$APP_URL" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || { echo "URL non valido: $APP_URL" >&2; exit 2; }
mkdir -p "$CACHE/gradle" "$CACHE/npm" "$OUT"
OUT="$(realpath "$OUT")"
install -d -m 700 "$SECRETS"

echo "== Builder"
docker build -q -t "$IMAGE" mobile/build >/dev/null

if [[ ! -f "$SECRETS/fitweek-release.jks" ]]; then
  echo "== Creo la chiave di firma (una sola volta) in $SECRETS"
  PASS="$(openssl rand -hex 24)"
  umask 077
  printf 'KEYSTORE_PASSWORD=%s\n' "$PASS" > "$SECRETS/android-keystore.env"
  docker run --rm -v "$SECRETS":/secrets "$IMAGE" keytool -genkeypair -keystore /secrets/fitweek-release.jks \
    -alias fitweek -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=FitWeek, O=Personal" \
    -storepass "$PASS" -keypass "$PASS" >/dev/null 2>&1
  chmod 600 "$SECRETS"/*
fi

new_key() { # $1 file .jks, $2 file .env, $3 alias, $4 nome nel certificato
  [[ -f "$SECRETS/$1" ]] && return
  echo "== Creo la chiave di firma $1 (una sola volta) in $SECRETS: conservala, senza non si aggiorna l'app"
  local pass; pass="$(openssl rand -hex 24)"
  ( umask 077; printf 'KEYSTORE_PASSWORD=%s\n' "$pass" > "$SECRETS/$2" )
  docker run --rm -v "$SECRETS":/secrets "$IMAGE" keytool -genkeypair -keystore "/secrets/$1" \
    -alias "$3" -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=$4" \
    -storepass "$pass" -keypass "$pass" >/dev/null 2>&1
  chmod 600 "$SECRETS"/*
}
[[ "$CHANNEL" == public ]] && new_key adnixus-public.jks adnixus-keystore.env adnixus Adnixus

# Canale next: le pagine del frontend entrano nell'APK, già configurate per il server indicato.
BUNDLE="$(mktemp -d)"
trap '[[ -d "$BUNDLE" ]] && rm -rf -- "$BUNDLE"' EXIT
[[ "$CHANNEL" == next ]] && scripts/bundle-www.sh "$BUNDLE" "$APP_URL"
[[ "$CHANNEL" == public ]] && scripts/bundle-www.sh "$BUNDLE" "" public

echo "== Compilo FitWeek $APP_VERSION ($CHANNEL) per ${APP_URL:-nessun server}"
docker run --rm \
  -e APP_URL="$APP_URL" -e APP_VERSION="$APP_VERSION" -e CHANNEL="$CHANNEL" -e TEST_APP_ID="$TEST_APP_ID" \
  -v "$PWD/mobile":/src:ro -v "$BUNDLE":/bundle:ro -v "$SECRETS":/secrets:ro -v "$OUT":/out \
  -v "$CACHE/gradle":/root/.gradle -v "$CACHE/npm":/root/.npm \
  "$IMAGE" bash /src/build/build-inside.sh
STEM=fitweek; [[ "$CHANNEL" == next ]] && STEM=fitweek-next; [[ "$CHANNEL" == public ]] && STEM=adnixus; [[ -n "$TEST_APP_ID" ]] && STEM=fitweek-test
echo "== Pronto: $OUT/$STEM.apk"
cat "$OUT/$STEM-apk.json"; echo
