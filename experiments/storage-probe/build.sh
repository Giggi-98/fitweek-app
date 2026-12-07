#!/usr/bin/env bash
# Compila l'APK di prova (debug, id app.fitweek.storageprobe) in un container usa-e-getta.
# Uso: experiments/storage-probe/build.sh CARTELLA_USCITA [--no-sqlite]
#   --no-sqlite: stessa app senza il plugin, solo per misurare quanto pesa il plugin nell'APK.
# Non usa la chiave di firma di FitWeek (firma debug generata da Gradle) e non scrive in mobile/dist.
set -euo pipefail
OUT="${1:?Indica la cartella di uscita}"
VARIANT=sqlite; [[ "${2:-}" == --no-sqlite ]] && VARIANT=nosqlite
SRC="$(cd "$(dirname "$0")" && pwd)"
CACHE="${HOME}/.cache/fitweek-android"
IMAGE=fitweek-android-builder:1
mkdir -p "$OUT" "$CACHE/gradle" "$CACHE/npm"
[[ "$(realpath "$OUT")" != */mobile/dist* ]] || { echo "Non scrivere in mobile/dist" >&2; exit 2; }

docker run --rm -e VARIANT="$VARIANT" \
  -v "$SRC":/src:ro -v "$(realpath "$OUT")":/out \
  -v "$CACHE/gradle":/root/.gradle -v "$CACHE/npm":/root/.npm \
  "$IMAGE" bash -euo pipefail -c '
    rm -rf /work/app && mkdir -p /work/app && cp -r /src/package.json /src/capacitor.config.json /src/www /work/app/
    [[ -f /src/package-lock.json && "$VARIANT" == sqlite ]] && cp /src/package-lock.json /work/app/
    cd /work/app
    if [[ "$VARIANT" == nosqlite ]]; then
      node -e "const f=\"package.json\",p=require(\"./\"+f);delete p.dependencies[\"@capacitor-community/sqlite\"];require(\"fs\").writeFileSync(f,JSON.stringify(p,null,2))"
    fi
    if [[ -f package-lock.json ]]; then npm ci --no-audit --no-fund --loglevel=error
    else npm install --no-audit --no-fund --loglevel=error --save-exact; fi
    [[ "$VARIANT" == sqlite ]] && cp package-lock.json /out/package-lock.json
    npx cap add android
    sed -i "s/minSdkVersion = [0-9]*/minSdkVersion = 26/" android/variables.gradle   # come l app vera (D-040)
    grep -q "minSdkVersion = 26" android/variables.gradle
    npx cap sync android
    (cd android && ./gradlew --no-daemon -q assembleDebug)
    cp android/app/build/outputs/apk/debug/app-debug.apk "/out/storage-probe-$VARIANT-debug.apk"
    cp android/variables.gradle "/out/variables-$VARIANT.gradle"
    chmod a+r /out/*
  '
ls -l "$OUT"
