"""API v1 per i dati "leggeri" della routine: pesate, sonno, note per esercizio, passi,
battito a riposo, HRV e SpO2 letti dall'orologio; spesa reale settimanale in sola lettura (legacy).

Sono tutti inserimenti facoltativi e modificabili; lo storico non viene mai sovrascritto in blocco.
Il sonno è indicizzato sul giorno del RISVEGLIO (la notte tra lunedì e martedì è di martedì).
Le notti importate dall'orologio (`source = health_connect`) non prendono mai il posto di una notte scritta o
eliminata dall'utente (D-040). Le pesate (D-116) sono una per giorno; una pesata dalla bilancia entra solo in un giorno
che non ne ha mai avuta una, nemmeno eliminata.
"""
import sqlite3
from datetime import date, timedelta
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, Query

from . import domain
from .config import Settings
from .db import connect, transaction
from .schemas import ExerciseNotePut, HealthDayPut, IsoDate, SleepPut, WeightPut
from .security import check_origin
from .workouts import STALE, edit_time, is_stale, now_iso, today


def _rows(c: sqlite3.Connection, sql: str, params: tuple = ()) -> list[dict]:
    c.row_factory = sqlite3.Row
    return [dict(r) for r in c.execute(sql, params)]


SLEEP_COLS = "date, bed_time, wake_time, source, note, deep_min, light_min, rem_min, awake_min"
HEALTH_COLS = "date, steps, resting_hr, hrv_ms, spo2"
KEPT = {"ok": True, "kept": True}  # importazione non applicata: quella notte l'ha decisa l'utente


def sleep_rows(c: sqlite3.Connection, first: str, last: str) -> list[dict]:
    rows = _rows(c, f"SELECT {SLEEP_COLS} FROM sleep_logs"
                    " WHERE date BETWEEN ? AND ? AND deleted_at IS NULL ORDER BY date", (first, last))
    for r in rows:
        r["duration_min"] = domain.sleep_minutes(r["bed_time"], r["wake_time"])
    return rows


def sleep_summary(rows: list[dict]) -> dict:
    """Medie calcolate su `rows`; None se non ci sono notti registrate."""
    if not rows:
        return {"nights": 0, "duration_avg_min": None, "bedtime_avg": None}
    return {
        "nights": len(rows),
        "duration_avg_min": round(sum(r["duration_min"] for r in rows) / len(rows)),
        "bedtime_avg": domain.average_clock([r["bed_time"] for r in rows]),
    }


def _saved_at(c: sqlite3.Connection, table: str, key: str, value: str) -> str | None:
    """Orario dell'ultima modifica salvata (tabella e colonna sono costanti del codice, mai input)."""
    row = c.execute(f"SELECT updated_at FROM {table} WHERE {key}=?", (value,)).fetchone()
    return row[0] if row else None


def user_owns_night(c: sqlite3.Connection, day: str) -> bool:
    """Vero se la notte è stata scritta a mano o eliminata: un'importazione dall'orologio non la tocca.
    Stessa regola sul telefono: `sleep_owned` in static/js/local.js (confronto in tests/e2e/health.e2e.js)."""
    row = c.execute("SELECT source, deleted_at FROM sleep_logs WHERE date=?", (day,)).fetchone()
    return bool(row and (row[0] == "manual" or row[1]))


WEIGHT_COLS = "date, weight, waist, note, source"


def weight_rows(c: sqlite3.Connection) -> list[dict]:
    """Tutte le pesate non eliminate, dalla più vecchia: lo storico serve intero a grafici e medie."""
    return _rows(c, f"SELECT {WEIGHT_COLS} FROM weight_logs WHERE deleted_at IS NULL ORDER BY date")


def save_weight(c: sqlite3.Connection, day: str, body: WeightPut, edited: str) -> dict:
    """Scrive la pesata del giorno. Dalla bilancia solo in un giorno senza righe (stessa regola sul telefono:
    `weight` in `applyWrite`, static/js/local.js)."""
    saved = c.execute("SELECT updated_at FROM weight_logs WHERE date=?", (day,)).fetchone()
    if body.source == "health_connect" and saved:
        return KEPT
    if is_stale(saved and saved[0], edited):
        return STALE
    c.execute(
        "INSERT INTO weight_logs (date, weight, waist, note, source, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
        " ON CONFLICT(date) DO UPDATE SET weight=excluded.weight, waist=excluded.waist, note=excluded.note,"
        " source=excluded.source, updated_at=excluded.updated_at, deleted_at=NULL",
        (day, body.weight, body.waist, body.note, body.source, edited),
    )
    return {"ok": True}


def delete_weight(c: sqlite3.Connection, day: str, edited: str) -> dict:
    if is_stale(_saved_at(c, "weight_logs", "date", day), edited):
        return STALE
    c.execute("UPDATE weight_logs SET deleted_at=?, updated_at=? WHERE date=?", (edited, edited, day))
    return {"ok": True}


def by_day(weights: list[dict]) -> dict[str, dict]:
    """Pesate del blob per giorno, la prima di ogni giorno (come la migrazione 20)."""
    days: dict[str, dict] = {}
    for w in weights:
        days.setdefault(w["date"], w)
    return days


def bridge_blob_weights(c: sqlite3.Connection, old: list[dict], new: list[dict]) -> None:
    """App fino alla 1.38 (D-116): scrivono le pesate nello stato a blob. Ciò che cambiano lì rispetto al blob salvato
    passa nella tabella; le app nuove non toccano più `weights` del blob, che per loro resta uguale."""
    before, after = by_day(old), by_day(new)
    fields = ("weight", "waist", "note", "source")
    now = now_iso()
    for day, w in after.items():
        if day not in before or any(w.get(f) != before[day].get(f) for f in fields):
            save_weight(c, day, WeightPut(**{f: w[f] for f in fields if w.get(f) is not None}), now)
    for day in before.keys() - after.keys():
        delete_weight(c, day, now)


def build_router(settings: Settings, require_session: Callable) -> APIRouter:
    r = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])
    writes = [Depends(check_origin)]

    # ---- sonno -----------------------------------------------------------------------------
    @r.get("/sleep")
    def list_sleep(date_from: IsoDate | None = Query(default=None, alias="from"),
                   date_to: IsoDate | None = Query(default=None, alias="to")):
        last = date_to or today().isoformat()
        first = date_from or (date.fromisoformat(last) - timedelta(days=59)).isoformat()
        with connect(settings.db_path) as c:
            rows = sleep_rows(c, first, last)
        return {"items": rows, "summary": sleep_summary(rows)}

    @r.put("/sleep/{day}", dependencies=writes)
    def put_sleep(day: IsoDate, body: SleepPut, edited: str = Depends(edit_time)):
        now = edited
        with connect(settings.db_path) as c, transaction(c):
            if body.source == "health_connect" and user_owns_night(c, day):
                return KEPT
            if is_stale(_saved_at(c, "sleep_logs", "date", day), edited):
                return STALE
            c.execute(
                "INSERT INTO sleep_logs (date, bed_time, wake_time, source, note, deep_min, light_min, rem_min,"
                " awake_min, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(date) DO UPDATE SET bed_time=excluded.bed_time, wake_time=excluded.wake_time,"
                " source=excluded.source, note=excluded.note, deep_min=excluded.deep_min,"
                " light_min=excluded.light_min, rem_min=excluded.rem_min, awake_min=excluded.awake_min,"
                " updated_at=excluded.updated_at, deleted_at=NULL",
                (day, body.bed_time, body.wake_time, body.source, body.note, body.deep_min, body.light_min,
                 body.rem_min, body.awake_min, now),
            )
        return {"ok": True, "duration_min": domain.sleep_minutes(body.bed_time, body.wake_time)}

    @r.delete("/sleep/{day}", dependencies=writes)
    def delete_sleep(day: IsoDate, edited: str = Depends(edit_time)):
        with connect(settings.db_path) as c, transaction(c):
            if is_stale(_saved_at(c, "sleep_logs", "date", day), edited):
                return STALE
            c.execute("UPDATE sleep_logs SET deleted_at=?, updated_at=? WHERE date=?", (edited, edited, day))
        return {"ok": True}

    # ---- pesate (D-116) ----------------------------------------------------------------------
    @r.get("/weights")
    def list_weights():
        with connect(settings.db_path) as c:
            return {"items": weight_rows(c)}

    @r.put("/weights/{day}", dependencies=writes)
    def put_weight(day: IsoDate, body: WeightPut, edited: str = Depends(edit_time)):
        with connect(settings.db_path) as c, transaction(c):
            return save_weight(c, day, body, edited)

    @r.delete("/weights/{day}", dependencies=writes)
    def remove_weight(day: IsoDate, edited: str = Depends(edit_time)):
        with connect(settings.db_path) as c, transaction(c):
            return delete_weight(c, day, edited)

    # ---- note per esercizio (restano tra una seduta e l'altra: sedile, presa, fastidi) ----------
    @r.get("/exercise-notes")
    def list_exercise_notes():
        with connect(settings.db_path) as c:
            return {"items": _rows(c, "SELECT exercise_id, note, updated_at FROM exercise_notes WHERE note <> ''")}

    @r.put("/exercise-notes/{exercise_id}", dependencies=writes)
    def put_exercise_note(exercise_id: str, body: ExerciseNotePut, edited: str = Depends(edit_time)):
        if not (1 <= len(exercise_id) <= 64) or not exercise_id.replace("-", "").replace("_", "").isalnum():
            raise HTTPException(status_code=422, detail="Esercizio non valido")
        with connect(settings.db_path) as c, transaction(c):
            if is_stale(_saved_at(c, "exercise_notes", "exercise_id", exercise_id), edited):
                return STALE
            c.execute(
                "INSERT INTO exercise_notes (exercise_id, note, updated_at) VALUES (?, ?, ?)"
                " ON CONFLICT(exercise_id) DO UPDATE SET note=excluded.note, updated_at=excluded.updated_at",
                (exercise_id, body.note.strip(), edited),
            )
        return {"ok": True}

    # ---- spesa reale per settimana: sola lettura (legacy, D-051) ------------------------------
    @r.get("/grocery-spend")
    def list_grocery_spend(limit: int = Query(default=12, ge=1, le=104)):
        with connect(settings.db_path) as c:
            rows = _rows(c, "SELECT week_start, amount, note FROM grocery_spend ORDER BY week_start DESC LIMIT ?", (limit,))
        return {"items": rows}

    # ---- passi e battito a riposo per giorno (dall'orologio, via Health Connect) ------------------
    @r.get("/health-days")
    def list_health_days(date_from: IsoDate | None = Query(default=None, alias="from"),
                         date_to: IsoDate | None = Query(default=None, alias="to")):
        last = date_to or today().isoformat()
        first = date_from or (date.fromisoformat(last) - timedelta(days=59)).isoformat()
        with connect(settings.db_path) as c:
            return {"items": _rows(c, f"SELECT {HEALTH_COLS} FROM health_days WHERE date BETWEEN ? AND ?"
                                      " ORDER BY date", (first, last))}

    @r.put("/health-days/{day}", dependencies=writes)
    def put_health_day(day: IsoDate, body: HealthDayPut, edited: str = Depends(edit_time)):
        with connect(settings.db_path) as c, transaction(c):
            if is_stale(_saved_at(c, "health_days", "date", day), edited):
                return STALE
            c.execute(
                "INSERT INTO health_days (date, steps, resting_hr, hrv_ms, spo2, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(date) DO UPDATE SET steps=excluded.steps, resting_hr=excluded.resting_hr,"
                " hrv_ms=excluded.hrv_ms, spo2=excluded.spo2, updated_at=excluded.updated_at",
                (day, body.steps, body.resting_hr, body.hrv_ms, body.spo2, edited),
            )
        return {"ok": True}

    return r
