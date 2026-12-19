"""API v1 per la giornata: promemoria/agenda, riepilogo settimanale; pasti abituali, diario e catalogo in sola
lettura (legacy, D-051).

Le calorie sono sempre "teoriche": somma dei valori stimati o dichiarati dei pasti registrati.
Ogni risposta riporta quanti pasti non hanno valori, così l'interfaccia non spaccia una
somma parziale per completa.
"""
import json
import sqlite3
from datetime import date, datetime, timedelta
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, Query

from . import domain
from .config import Settings
from .db import connect, transaction
from .schemas import IsoDate, ReminderAck, ReminderPut
from .security import check_origin
from .tracking import sleep_rows, sleep_summary
from .workouts import STALE, TZ, edit_time, is_stale, now_iso, today

MEAL_ACTION = "log_meal"


def _rows(c: sqlite3.Connection, sql: str, params: tuple = ()) -> list[dict]:
    c.row_factory = sqlite3.Row
    return [dict(r) for r in c.execute(sql, params)]


def _blob(c: sqlite3.Connection) -> dict:
    return json.loads(c.execute("SELECT json FROM app_state WHERE id=1").fetchone()[0])


def parse_items(row: dict) -> dict:
    row["items"] = json.loads(row["items"]) if row.get("items") else []
    return row


def monday_of(d: date) -> date:
    return d - timedelta(days=d.weekday())


def agenda_for(c: sqlite3.Connection, d: date, now: datetime | None = None) -> list[dict]:
    """Promemoria del giorno con stato: done | skipped | snoozed | pending, e se sono già scaduti."""
    iso = d.isoformat()
    reminders = _rows(c, "SELECT * FROM reminders WHERE weekday=? AND enabled=1 ORDER BY time, id", (d.weekday(),))
    acks = {a["reminder_id"]: a for a in _rows(c, "SELECT * FROM reminder_acks WHERE date=?", (iso,))}
    meals = {}
    for m in _rows(c, "SELECT id, slot, status, description FROM meal_logs WHERE date=? AND deleted_at IS NULL"
                      " ORDER BY logged_at", (iso,)):
        meals.setdefault(m["slot"], m)
    weighed = c.execute("SELECT 1 FROM weight_logs WHERE date=? AND deleted_at IS NULL", (iso,)).fetchone() is not None
    trained = c.execute("SELECT 1 FROM workout_sessions WHERE date=? AND deleted_at IS NULL"
                        " AND status IN ('done','in_progress') LIMIT 1", (iso,)).fetchone() is not None
    now = now or datetime.now(TZ)
    out = []
    for r in reminders:
        state, detail, meal_id = "pending", "", None
        if r["action"] == MEAL_ACTION and r["slot"] in meals:
            m = meals[r["slot"]]
            state, detail, meal_id = ("done" if m["status"] == "eaten" else "skipped"), m["description"], m["id"]
        elif r["action"] == "log_weight" and weighed:
            state = "done"
        elif r["action"] == "start_workout" and trained:
            state = "done"
        ack = acks.get(r["id"])
        if state == "pending" and ack:
            if ack["status"] == "done":
                state = "done"
            elif ack["status"] == "dismissed":
                state = "skipped"
            elif ack["snooze_until"] and datetime.fromisoformat(ack["snooze_until"]) > now:
                state = "snoozed"
        due_at = datetime.combine(d, datetime.strptime(r["time"], "%H:%M").time(), TZ)
        if state == "snoozed":
            due_at = datetime.fromisoformat(ack["snooze_until"])
        # meal_id: il pasto che ha chiuso il promemoria, così dalla giornata si apre direttamente il suo editor
        out.append({**r, "enabled": bool(r["enabled"]), "state": state, "detail": detail, "meal_id": meal_id,
                    "due_at": due_at.isoformat(timespec="minutes"), "due": state == "pending" and due_at <= now})
    return out


def one_per_day(sessions: list[dict], sets_done: dict) -> list[dict]:
    """Una giornata del programma registrata più volte lo stesso giorno (seduta riscritta) conta una volta, con la
    seduta che ha più serie fatte (D-092). Come `onePerDay` in static/js/stats.js: le due regole vanno tenute uguali."""
    best: dict = {}
    for s in sessions:
        key = (s["date"], s["routine"])
        if key not in best or sets_done.get(s["id"], 0) > sets_done.get(best[key]["id"], 0):
            best[key] = s
    return list(best.values())


def weekly_summary(c: sqlite3.Connection, week_start: date) -> dict:
    days = [week_start + timedelta(days=i) for i in range(7)]
    first, last = days[0].isoformat(), days[-1].isoformat()
    blob = _blob(c)
    logs = _rows(c, "SELECT * FROM meal_logs WHERE date BETWEEN ? AND ? AND deleted_at IS NULL", (first, last))
    expected = {wd: n for wd, n in c.execute(
        "SELECT weekday, count(*) FROM reminders WHERE enabled=1 AND action=? GROUP BY weekday", (MEAL_ACTION,))}
    sessions = _rows(c, "SELECT id, routine, week, date, status FROM workout_sessions WHERE date BETWEEN ? AND ?"
                        " AND deleted_at IS NULL AND status='done'", (first, last))
    sets_done = dict(c.execute(
        "SELECT session_id, count(*) FROM set_logs WHERE completed=1 AND session_id IN"
        " (SELECT id FROM workout_sessions WHERE date BETWEEN ? AND ? AND deleted_at IS NULL AND status='done')"
        " GROUP BY session_id", (first, last)).fetchall())
    sessions = one_per_day(sessions, sets_done)
    start = date.fromisoformat(blob["profile"]["startDate"])
    pweek = domain.program_week(start, domain.program_clock(blob, week_start), domain.weeks_of(blob))
    routines = blob.get("routines", {})
    deload = domain.is_deload(blob, pweek)
    planned_by_routine = {r: sum(domain.planned_sets(ex["sets"], pweek, deload) for ex in exs) for r, exs in routines.items()}

    out_days = []
    for d in days:
        iso = d.isoformat()
        dl = [m for m in logs if m["date"] == iso]
        eaten = [m for m in dl if m["status"] == "eaten"]
        with_kcal = [m for m in eaten if m["kcal"] is not None]
        out_days.append({
            "date": iso,
            "meals_eaten": len(eaten),
            "meals_skipped": len(dl) - len(eaten),
            "meals_expected": expected.get(d.weekday(), 0),
            "meals_without_values": len(eaten) - len(with_kcal),
            "kcal_estimate": round(sum(m["kcal"] for m in with_kcal)) if with_kcal else None,
            "protein_estimate_g": round(sum(m["protein_g"] or 0 for m in with_kcal)) if with_kcal else None,
            "workouts": [{"routine": s["routine"], "sets_done": sets_done.get(s["id"], 0),
                          "sets_planned": planned_by_routine.get(s["routine"], 0)}
                         for s in sessions if s["date"] == iso],
        })
    weights = [r[0] for r in c.execute("SELECT weight FROM weight_logs WHERE date BETWEEN ? AND ?"
                                         " AND deleted_at IS NULL", (first, last))]
    nights = sleep_rows(c, first, last)
    sleep_by_day = {n["date"]: n for n in nights}
    for x in out_days:
        x["sleep"] = sleep_by_day.get(x["date"])
    logged_days = [x for x in out_days if x["kcal_estimate"] is not None]
    scheduled = [r for r in domain.schedule_of(blob).values() if r in planned_by_routine]
    return {
        "week_start": first,
        "program_week": pweek,
        "days": out_days,
        "totals": {
            "kcal_estimate_avg": round(sum(x["kcal_estimate"] for x in logged_days) / len(logged_days)) if logged_days else None,
            "protein_estimate_avg_g": round(sum(x["protein_estimate_g"] for x in logged_days) / len(logged_days)) if logged_days else None,
            "days_with_values": len(logged_days),
            "meals_eaten": sum(x["meals_eaten"] for x in out_days),
            "meals_expected": sum(x["meals_expected"] for x in out_days),
            "meals_without_values": sum(x["meals_without_values"] for x in out_days),
            "workouts_done": len(sessions),
            "workouts_planned": len(scheduled),
            "sets_done": sum(sets_done.get(s["id"], 0) for s in sessions),
            "sets_planned": sum(planned_by_routine[r] for r in scheduled),
            "weight_avg": round(sum(weights) / len(weights), 1) if weights else None,
            "weigh_ins": len(weights),
            "sleep": sleep_summary(nights),
        },
        # Riferimenti scelti dall'utente in Impostazioni (None = non impostati): solo confronto, mai prescrizione.
        "targets": {"protein_g": blob["profile"].get("proteinTarget"), "kcal": blob["profile"].get("kcalTarget")},
        "estimate_note": "Calorie e proteine sono stime teoriche dai pasti registrati, non misure.",
    }


def build_router(settings: Settings, require_session: Callable) -> APIRouter:
    r = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])
    writes = [Depends(check_origin)]

    # ---- alimentazione: sola lettura (legacy, D-049/D-051) ---------------------------------
    # Le letture restano perché l'app 1.22 installata le chiede tutte all'avvio: senza, non si aprirebbe.
    # Le scritture rispondono 410 (app/legacy.py).
    @r.get("/meal-templates")
    def list_templates():
        with connect(settings.db_path) as c:
            return {"items": _rows(c, "SELECT * FROM meal_templates WHERE deleted_at IS NULL ORDER BY position, name")}

    @r.get("/meal-logs")
    def list_meal_logs(date_from: IsoDate = Query(alias="from"), date_to: IsoDate = Query(alias="to")):
        with connect(settings.db_path) as c:
            rows = _rows(c, "SELECT * FROM meal_logs WHERE date BETWEEN ? AND ? AND deleted_at IS NULL"
                            " ORDER BY date, logged_at", (date_from, date_to))
            return {"items": [parse_items(r) for r in rows]}

    @r.get("/foods")
    def list_foods():
        with connect(settings.db_path) as c:
            return {"items": _rows(c, "SELECT * FROM foods WHERE deleted_at IS NULL"
                                      " ORDER BY category, use_count DESC, name")}

    @r.get("/takeaway")
    def takeaway(day: IsoDate | None = Query(default=None, alias="date")):
        """Voci segnate "lo porto a casa" nei pasti del giorno (es. il secondo della mensa per la cena)."""
        d = day or today().isoformat()
        with connect(settings.db_path) as c:
            rows = _rows(c, "SELECT items FROM meal_logs WHERE date=? AND deleted_at IS NULL AND items IS NOT NULL", (d,))
        found = [i for r in rows for i in json.loads(r["items"]) if i.get("takeaway")]
        return {"date": d, "items": found}

    # ---- promemoria e agenda ---------------------------------------------------------------
    @r.get("/reminders")
    def list_reminders():
        with connect(settings.db_path) as c:
            items = _rows(c, "SELECT * FROM reminders ORDER BY weekday, time, id")
        for i in items:
            i["enabled"] = bool(i["enabled"])
        return {"items": items}

    @r.put("/reminders/{rid}", dependencies=writes)
    def put_reminder(rid: str, body: ReminderPut, edited: str = Depends(edit_time)):
        _check_id(rid)
        if body.action == MEAL_ACTION and not body.slot:
            raise HTTPException(status_code=422, detail="Un promemoria pasto richiede il tipo di pasto")
        now = edited
        with connect(settings.db_path) as c, transaction(c):
            if is_stale(_saved_at(c, "reminders", rid), edited) or is_stale(_deleted_at(c, rid), edited):
                return STALE  # più vecchia del promemoria salvato, oppure della sua eliminazione
            c.execute("DELETE FROM reminder_tombstones WHERE id=?", (rid,))  # ricreato dopo l'eliminazione
            c.execute(
                "INSERT INTO reminders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET"
                " weekday=excluded.weekday, time=excluded.time, kind=excluded.kind, slot=excluded.slot,"
                " title=excluded.title, action=excluded.action, enabled=excluded.enabled, updated_at=excluded.updated_at",
                (rid, body.weekday, body.time, body.kind, body.slot, body.title, body.action, int(body.enabled), now, now),
            )
        return {"ok": True}

    @r.delete("/reminders/{rid}", dependencies=writes)
    def delete_reminder(rid: str, edited: str = Depends(edit_time)):
        _check_id(rid)
        with connect(settings.db_path) as c, transaction(c):
            if is_stale(_saved_at(c, "reminders", rid), edited):
                return STALE  # modificato dopo l'eliminazione chiesta: resta
            c.execute("DELETE FROM reminder_acks WHERE reminder_id=?", (rid,))
            c.execute("DELETE FROM reminders WHERE id=?", (rid,))
            c.execute("INSERT INTO reminder_tombstones (id, deleted_at) VALUES (?, ?)"
                      " ON CONFLICT(id) DO UPDATE SET deleted_at=excluded.deleted_at", (rid, edited))
        return {"ok": True}

    @r.put("/reminders/{rid}/ack", dependencies=writes)
    def ack_reminder(rid: str, body: ReminderAck):
        until = None
        if body.status == "snoozed":
            until = (datetime.now(TZ) + timedelta(minutes=body.snooze_minutes or 15)).isoformat(timespec="seconds")
        with connect(settings.db_path) as c, transaction(c):
            if not c.execute("SELECT 1 FROM reminders WHERE id=?", (rid,)).fetchone():
                raise HTTPException(status_code=404, detail="Promemoria non trovato")
            c.execute(
                "INSERT INTO reminder_acks VALUES (?, ?, ?, ?, ?) ON CONFLICT(reminder_id, date) DO UPDATE SET"
                " status=excluded.status, snooze_until=excluded.snooze_until, at=excluded.at",
                (rid, body.date, body.status, until, now_iso()),
            )
        return {"ok": True, "snooze_until": until}

    @r.get("/agenda")
    def get_agenda(day: IsoDate | None = Query(default=None, alias="date")):
        d = date.fromisoformat(day) if day else today()
        with connect(settings.db_path) as c:
            return {"date": d.isoformat(), "items": agenda_for(c, d)}

    @r.get("/weekly-summary")
    def get_weekly_summary(week_start: IsoDate | None = Query(default=None)):
        d = monday_of(date.fromisoformat(week_start) if week_start else today())
        with connect(settings.db_path) as c:
            return weekly_summary(c, d)

    return r


def _deleted_at(c: sqlite3.Connection, rid: str) -> str | None:
    """Quando il promemoria è stato eliminato l'ultima volta (segno in `reminder_tombstones`), o None."""
    row = c.execute("SELECT deleted_at FROM reminder_tombstones WHERE id=?", (rid,)).fetchone()
    return row[0] if row else None


def _saved_at(c: sqlite3.Connection, table: str, rid: str) -> str | None:
    """Orario dell'ultima modifica salvata della riga (la tabella è una costante del codice, mai input)."""
    row = c.execute(f"SELECT updated_at FROM {table} WHERE id=?", (rid,)).fetchone()
    return row[0] if row else None


def _check_id(value: str) -> None:
    if not (1 <= len(value) <= 64) or not value.replace("-", "").replace("_", "").isalnum():
        raise HTTPException(status_code=422, detail="Identificativo non valido")

