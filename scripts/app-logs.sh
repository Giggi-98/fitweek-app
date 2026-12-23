#!/usr/bin/env bash
# Diario dell'app (D-067): le ultime voci mandate dai dispositivi, lette dal DB live in SOLA LETTURA.
# Uso: scripts/app-logs.sh [quante, predefinito 100] [debug|info|warn|error]   (dalla più vecchia alla più recente)
set -euo pipefail
N="${1:-100}"
LEVEL="${2:-}"
[[ "$N" =~ ^[0-9]+$ ]] || { echo "Numero di voci non valido: $N" >&2; exit 2; }
[[ -z "$LEVEL" || "$LEVEL" =~ ^(debug|info|warn|error)$ ]] || { echo "Livello non valido: $LEVEL" >&2; exit 2; }
docker exec -i fitweek python - "$N" "$LEVEL" <<'PY'
import sqlite3, sys
n, level = int(sys.argv[1]), sys.argv[2]
c = sqlite3.connect("file:/data/fitweek.sqlite?mode=ro", uri=True)
where, params = ("WHERE level=?", (level,)) if level else ("", ())
rows = c.execute(f"SELECT at, platform, app_version, client_id, level, source, message, detail, count FROM client_logs"
                 f" {where} ORDER BY id DESC LIMIT ?", (*params, n)).fetchall()
for at, platform, version, client, lvl, source, message, detail, count in reversed(rows):
    times = f" ×{count}" if count > 1 else ""
    print(f"{at[:19]} {lvl:5} {platform}/{version} [{client}] {source}: {message}{times}")
    if detail and lvl in ("warn", "error"):
        print("    " + "\n    ".join(detail.splitlines()[:6]))
PY
