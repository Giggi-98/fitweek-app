"""Copia dei dati per l'app autonoma: tutte le righe che servono a lavorare senza rete, in una sola lettura.

L'app tiene questa copia sul telefono, ci applica sopra le modifiche ancora in coda e da lì ricostruisce
agenda, diario e riepilogo quando il server non risponde (`static/js/local.js`). Il server resta la copia
che fa fede: a coda vuota il telefono riparte da ciò che arriva da qui.
"""
import sqlite3
from datetime import timedelta
from typing import Callable

from fastapi import APIRouter, Depends, Query

from .config import Settings
from .daily import parse_items
from .db import connect, snapshot
from .tracking import HEALTH_COLS, SLEEP_COLS, weight_rows
from .workouts import now_iso, today


def _rows(c: sqlite3.Connection, sql: str, params: tuple = ()) -> list[dict]:
    c.row_factory = sqlite3.Row
    return [dict(r) for r in c.execute(sql, params)]


def build_router(settings: Settings, require_session: Callable) -> APIRouter:
    r = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])

    @r.get("/sync/snapshot")
    def get_snapshot(days: int = Query(default=60, ge=7, le=400)):
        """Righe non eliminate dei domini giornalieri. Diario, sonno, dati dell'orologio e conferme dei promemoria
        sono limitati agli ultimi `days` giorni; cataloghi e promemoria sono completi. `sleep_owned` elenca le
        notti scritte o eliminate dall'utente, che l'importazione dall'orologio non tocca (D-040). Le pesate sono tutte
        (servono a grafici e medie); `weight_deleted` elenca i giorni di quelle eliminate, dove la bilancia non
        scrive (D-116). Lo stato a blob e le sedute hanno
        già le loro API (`/api/state`, `/api/v1/workout-sessions`)."""
        since = (today() - timedelta(days=days - 1)).isoformat()
        with connect(settings.db_path) as c, snapshot(c):
            reminders = _rows(c, "SELECT * FROM reminders ORDER BY weekday, time, id")
            for x in reminders:
                x["enabled"] = bool(x["enabled"])
            return {
                "as_of": now_iso(),
                "since": since,
                "meal_logs": [parse_items(m) for m in _rows(
                    c, "SELECT * FROM meal_logs WHERE date >= ? AND deleted_at IS NULL ORDER BY date, logged_at", (since,))],
                "meal_templates": _rows(c, "SELECT * FROM meal_templates WHERE deleted_at IS NULL ORDER BY position, name"),
                "foods": _rows(c, "SELECT * FROM foods WHERE deleted_at IS NULL ORDER BY category, use_count DESC, name"),
                "reminders": reminders,
                "reminder_acks": _rows(c, "SELECT * FROM reminder_acks WHERE date >= ?", (since,)),
                "sleep_logs": _rows(c, f"SELECT {SLEEP_COLS} FROM sleep_logs"
                                       " WHERE date >= ? AND deleted_at IS NULL ORDER BY date", (since,)),
                "sleep_owned": [r[0] for r in c.execute(
                    "SELECT date FROM sleep_logs WHERE date >= ? AND (source = 'manual' OR deleted_at IS NOT NULL)"
                    " ORDER BY date", (since,))],
                "health_days": _rows(c, f"SELECT {HEALTH_COLS} FROM health_days WHERE date >= ? ORDER BY date",
                                     (since,)),
                "weight_logs": weight_rows(c),
                "weight_deleted": [r[0] for r in c.execute(
                    "SELECT date FROM weight_logs WHERE deleted_at IS NOT NULL ORDER BY date")],
                "exercise_notes": _rows(c, "SELECT exercise_id, note, updated_at FROM exercise_notes WHERE note <> ''"),
                "grocery_spend": _rows(c, "SELECT week_start, amount, note FROM grocery_spend ORDER BY week_start DESC"),
            }

    return r
