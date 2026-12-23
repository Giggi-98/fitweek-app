"""Diario dell'app (1.25.9, D-067; dettagliato dalla 1.40.0, D-117): i dispositivi collegati mandano errori,
eccezioni ed eventi (avvio, aggiornamenti, richieste fallite e lente, lavoro in background e logcat su Android) e
cosa fa l'utente, serie comprese, così il comportamento sul telefono si può leggere dal server (`scripts/app-logs.sh`). Dati di diagnosi: non entrano nel backup né negli avvisi in tempo
reale, e si tengono al massimo KEEP_DAYS giorni e MAX_ROWS voci.
"""
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Callable

from fastapi import APIRouter, Depends, Query

from .config import Settings
from .db import connect, transaction
from .schemas import ClientLogBatch
from .security import check_origin

KEEP_DAYS = 30
MAX_ROWS = 100_000  # dalla 1.40.0 il diario è dettagliato (D-117)
COLS = "id, received_at, at, client_id, app_version, platform, level, source, message, detail, count"


def _utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds")


def prune(c: sqlite3.Connection, now: datetime) -> None:
    c.execute("DELETE FROM client_logs WHERE received_at < ?", (_utc(now - timedelta(days=KEEP_DAYS)),))
    c.execute("DELETE FROM client_logs WHERE id <= (SELECT id FROM client_logs ORDER BY id DESC LIMIT 1 OFFSET ?)", (MAX_ROWS,))


def build_router(settings: Settings, require_session: Callable) -> APIRouter:
    r = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])

    @r.post("/client-logs", dependencies=[Depends(check_origin)])
    def add_logs(body: ClientLogBatch):
        now = datetime.now(timezone.utc)
        with connect(settings.db_path) as c, transaction(c):
            c.executemany(
                "INSERT INTO client_logs (received_at, at, client_id, app_version, platform, level, source, message, detail, count)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [(_utc(now), e.at, body.client_id, body.app_version, body.platform, e.level, e.source, e.message, e.detail, e.count)
                 for e in body.entries],
            )
            prune(c, now)
        return {"stored": len(body.entries)}

    @r.get("/client-logs")
    def list_logs(limit: int = Query(default=200, ge=1, le=2000), level: str | None = Query(default=None, pattern="^(debug|info|warn|error)$")):
        with connect(settings.db_path) as c:
            c.row_factory = sqlite3.Row
            where, params = ("WHERE level=?", (level,)) if level else ("", ())
            rows = c.execute(f"SELECT {COLS} FROM client_logs {where} ORDER BY id DESC LIMIT ?", (*params, limit))
            return {"items": [dict(x) for x in rows]}

    return r
