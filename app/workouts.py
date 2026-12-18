"""API v1 per sedute e serie. Scritture idempotenti: ripetere la stessa richiesta non duplica."""
import json
import sqlite3
from datetime import date, datetime
from typing import Any, Callable
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from . import domain
from .config import Settings
from .db import connect, transaction
from .schemas import ProgramWeekPut, SessionCreate, SessionLayoutPut, SessionPatch, SetLogPut, WorkoutHeartPut
from .security import check_origin
from .seed import ROUTINES

TZ = ZoneInfo("Europe/Rome")
SESSION_COLS = (
    "id, routine, week, date, status, started_at, ended_at, duration_min, cardio_min, notes, source,"
    " created_at, updated_at, plan, layout, rev"
)
EMPTY_LAYOUT = {"v": {}, "at": {}}

SET_COLS = "exercise_id, set_index, kg, reps, rir, completed, kind, logged_at, set_id, performed_at, time_basis, updated_at, rev, note"


def now_iso() -> str:
    return datetime.now(TZ).isoformat(timespec="seconds")


EDIT_HEADER = "x-edited-at"  # orario in cui la modifica è stata fatta sul dispositivo (coda offline)
STALE = {"ok": True, "stale": True}  # risposta a una modifica più vecchia del dato già salvato: non applicata


def _moment(value: str | None) -> datetime | None:
    try:
        moment = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=TZ)


def edit_time(request: Request) -> str:
    """Quando è stata fatta la modifica: l'orario dichiarato dal dispositivo (una scrittura rimasta in coda
    offline arriva più tardi di quando è stata fatta), mai nel futuro; senza intestazione vale adesso.
    Al millisecondo, come lo manda il dispositivo: troncato al secondo, due modifiche fatte nello stesso
    secondo e arrivate in ordine inverso risulterebbero contemporanee e vincerebbe la più vecchia (FW-REV-009)."""
    now = datetime.now(TZ)
    moment = _moment(request.headers.get(EDIT_HEADER))
    return (min(moment.astimezone(TZ), now) if moment else now).isoformat(timespec="milliseconds")


def is_stale(stored: str | None, edited: str) -> bool:
    """Vero se il dato salvato è stato modificato DOPO la modifica in arrivo: vince l'ultima fatta, non l'ultima
    arrivata (es. telefono offline da lunedì che sincronizza mercoledì sopra una correzione fatta martedì dal PC).
    A parità esatta di orario (stesso millisecondo) non c'è un ordine da rispettare: vale l'ultima arrivata."""
    saved, incoming = _moment(stored), _moment(edited)
    return bool(saved and incoming and saved > incoming)


def heart_curve_json(curve: list[list[int]] | None) -> str | None:
    return json.dumps(curve, separators=(",", ":")) if curve else None


def merge_layout(layout: dict, changes: dict, edited: str) -> tuple[dict, list[str]]:
    """Applica le voci cambiate alla seduta: ogni voce vince se la modifica è la più recente per QUELLA voce
    (D-102). None toglie la voce ma ne ricorda l'orario, così un valore più vecchio non torna.
    Stessa regola in static/js/workout/session.js (`mergeLayout`). @returns (nuovo layout, voci scartate)"""
    values, times = dict(layout["v"]), dict(layout["at"])
    stale = []
    for entry, value in changes.items():
        if is_stale(times.get(entry), edited):
            stale.append(entry)
            continue
        times[entry] = edited
        if value is None:
            values.pop(entry, None)
        else:
            values[entry] = value
    return {"v": values, "at": times}, stale


def today() -> date:
    return datetime.now(TZ).date()


def _session_dict(row: sqlite3.Row, sets: list[dict], heart: dict | None) -> dict[str, Any]:
    d = dict(row)
    d["plan"] = json.loads(d["plan"]) if d["plan"] else None
    d["layout"] = json.loads(d["layout"]) if d["layout"] else dict(EMPTY_LAYOUT)
    d["sets"] = sets
    d["heart"] = heart
    return d


def load_sessions(c: sqlite3.Connection, where: str = "", params: tuple = (), limit: int = 50, offset: int = 0) -> list[dict]:
    c.row_factory = sqlite3.Row
    rows = c.execute(
        f"SELECT {SESSION_COLS} FROM workout_sessions WHERE deleted_at IS NULL {where}"
        " ORDER BY date DESC, created_at DESC, id LIMIT ? OFFSET ?",
        (*params, limit, offset),
    ).fetchall()
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    marks = ",".join("?" * len(ids))
    sets: dict[str, list[dict]] = {i: [] for i in ids}
    for s in c.execute(
        f"SELECT session_id, {SET_COLS} FROM set_logs"
        f" WHERE session_id IN ({marks}) ORDER BY exercise_id, set_index",
        ids,
    ):
        item = dict(s)
        item["completed"] = bool(item["completed"])
        sets[item.pop("session_id")].append(item)
    heart = {h["session_id"]: {"avg_bpm": h["avg_bpm"], "max_bpm": h["max_bpm"], "samples": h["samples"],
                               "curve": json.loads(h["curve"]) if h["curve"] else None}
             for h in c.execute(f"SELECT session_id, avg_bpm, max_bpm, samples, curve FROM workout_heart"
                                f" WHERE session_id IN ({marks})", ids)}
    return [_session_dict(r, sets[r["id"]], heart.get(r["id"])) for r in rows]


# Sedute aperte insieme (D-106): due dispositivi senza rete possono averne avviata una ciascuno. Si tengono tutte;
# /today indica come attiva la più recente e mette le altre in `other_open` (come localserver.js); ogni dispositivo
# lavora su quella che conduce (voce `owner` del layout, `ownSession` in static/js/workout/session.js).
MAX_OPEN = 5


def build_router(settings: Settings, require_session: Callable) -> APIRouter:
    r = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])
    writes = [Depends(check_origin)]

    def get_one(c: sqlite3.Connection, sid: str) -> dict:
        found = load_sessions(c, "AND id=?", (sid,), 1)
        if not found:
            raise HTTPException(status_code=404, detail="Seduta non trovata")
        return found[0]

    def read_state(c: sqlite3.Connection) -> dict:
        return json.loads(c.execute("SELECT json FROM app_state WHERE id=1").fetchone()[0])

    @r.get("/today")
    def get_today():
        d = today()
        with connect(settings.db_path) as c:
            state = read_state(c)
            start, weeks = date.fromisoformat(state["profile"]["startDate"]), domain.weeks_of(state)
            clock, paused = domain.program_clock(state, d), bool(state["profile"].get("pausedSince"))
            week = domain.program_week(start, clock, weeks)
            active = load_sessions(c, "AND status='in_progress'", (), MAX_OPEN)
            done_today = load_sessions(c, "AND date=? AND status='done'", (d.isoformat(),), 5)
            if paused:  # D-056: in pausa non si propone nessuna giornata
                routine = None
            elif state.get("rotation"):  # D-054: la giornata non dipende dal giorno della settimana
                # Contano solo le sedute delle giornate del programma: non le eliminate né le libere (D-071).
                order = list(state["routines"])
                last = c.execute(f"SELECT routine FROM workout_sessions WHERE status='done' AND deleted_at IS NULL"
                                 f" AND routine IN ({','.join('?' * len(order))}) ORDER BY date DESC, created_at DESC LIMIT 1",
                                 order).fetchone() if order else None
                ours = [x for x in done_today if x["routine"] in order]
                routine = ours[0]["routine"] if ours else domain.next_in_rotation(order, last["routine"] if last else None)
            else:
                routine = domain.routine_for(d, domain.schedule_of(state))
        return {
            "date": d.isoformat(),
            "weekday": d.weekday(),
            "routine": routine,
            "program_week": week,
            "program_weeks": weeks,
            "program_over": domain.program_over(start, clock, weeks),
            "paused": paused,
            "active_session": active[0] if active else None,
            "other_open": active[1:],
            "done_today": done_today,
        }

    @r.get("/program/original")
    def original_program():
        """La scheda del PDF così com'è stata verificata (`app/seed.py`, docs/TRAINING_PROGRAM.md): l'app la usa
        per mostrare cosa è stato modificato e per ripristinare un esercizio o una giornata."""
        return {"routines": ROUTINES}

    @r.put("/program-week", dependencies=writes)
    def set_program_week(body: ProgramWeekPut):
        """Imposta la settimana corrente spostando la data di inizio (unica fonte di verità); con il programma in
        pausa la settimana è quella del giorno della pausa (D-056)."""
        with connect(settings.db_path) as c, transaction(c):
            version, blob = c.execute("SELECT version, json FROM app_state WHERE id=1").fetchone()
            state = json.loads(blob)
            start = domain.start_date_for_week(body.week, domain.program_clock(state, today()))
            state["profile"]["startDate"] = start.isoformat()
            state["profile"]["week"] = body.week
            c.execute("UPDATE app_state SET version=?, json=? WHERE id=1",
                      (version + 1, json.dumps(state, ensure_ascii=False)))
        return {"ok": True, "startDate": start.isoformat(), "version": version + 1}

    @r.get("/workout-sessions")
    def list_sessions(
        routine: str | None = Query(default=None, max_length=20),
        status: str | None = Query(default=None, pattern="^(in_progress|done|skipped)$"),
        limit: int = Query(default=50, ge=1, le=500),
        offset: int = Query(default=0, ge=0, le=1_000_000),  # pagine dello storico completo per l'archivio del telefono (D-097)
    ):
        where, params = "", []
        if routine:
            where += " AND routine=?"
            params.append(routine)
        if status:
            where += " AND status=?"
            params.append(status)
        with connect(settings.db_path) as c:
            return {"items": load_sessions(c, where, tuple(params), limit, offset)}

    @r.get("/workout-sessions/{sid}")
    def get_session(sid: str):
        with connect(settings.db_path) as c:
            return get_one(c, sid)

    @r.post("/workout-sessions", dependencies=writes)
    def create_session(body: SessionCreate, edited: str = Depends(edit_time)):
        now = now_iso()
        with connect(settings.db_path) as c, transaction(c):
            c.execute(
                "INSERT OR IGNORE INTO workout_sessions (id, routine, week, date, status, started_at,"
                " created_at, updated_at, plan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (body.id, body.routine, body.week, body.date, body.status,
                 edited if body.status == "in_progress" else None, now, now,  # inizio vero anche se arriva dalla coda
                 json.dumps(body.plan.model_dump(), ensure_ascii=False) if body.plan else None),
            )
            return get_one(c, body.id)

    @r.patch("/workout-sessions/{sid}", dependencies=writes)
    def patch_session(sid: str, body: SessionPatch, edited: str = Depends(edit_time)):
        changes = body.model_dump(exclude_unset=True)
        with connect(settings.db_path) as c, transaction(c):
            current = get_one(c, sid)
            if changes.get("status") == "done" and not current["ended_at"] and "ended_at" not in changes:
                changes["ended_at"] = edited  # fine vera anche se arriva dalla coda
            if (changes.get("status") == "done" and "duration_min" not in changes
                    and current["duration_min"] is None and current["started_at"]):
                end = datetime.fromisoformat(changes.get("ended_at") or current["ended_at"])
                start = datetime.fromisoformat(current["started_at"])
                changes["duration_min"] = max(0, round((end - start).total_seconds() / 60))
            if changes:
                changes["updated_at"] = now_iso()
                cols = ", ".join(f"{k}=?" for k in changes)
                c.execute(f"UPDATE workout_sessions SET {cols}, rev=rev+1 WHERE id=?", (*changes.values(), sid))
            return get_one(c, sid)

    @r.put("/workout-heart/{sid}", dependencies=writes)
    def put_heart(sid: str, body: WorkoutHeartPut, edited: str = Depends(edit_time)):
        """Battito della seduta letto dall'orologio. Su una seduta eliminata non si applica (e non è un errore:
        la scrittura può essere partita dal telefono prima di sapere dell'eliminazione)."""
        with connect(settings.db_path) as c, transaction(c):
            session = c.execute("SELECT deleted_at FROM workout_sessions WHERE id=?", (sid,)).fetchone()
            if not session:
                raise HTTPException(status_code=404, detail="Seduta non trovata")
            if session[0]:
                return {"ok": True, "kept": True}
            saved = c.execute("SELECT updated_at FROM workout_heart WHERE session_id=?", (sid,)).fetchone()
            if is_stale(saved[0] if saved else None, edited):
                return STALE
            c.execute(
                "INSERT INTO workout_heart (session_id, avg_bpm, max_bpm, samples, curve, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET avg_bpm=excluded.avg_bpm,"
                " max_bpm=excluded.max_bpm, samples=excluded.samples, curve=excluded.curve, updated_at=excluded.updated_at",
                (sid, body.avg_bpm, body.max_bpm, body.samples, heart_curve_json(body.curve), edited),
            )
        return {"ok": True}

    @r.put("/workout-sessions/{sid}/layout", dependencies=writes)
    def put_layout(sid: str, body: SessionLayoutPut, edited: str = Depends(edit_time)):
        with connect(settings.db_path) as c, transaction(c):
            current = get_one(c, sid)
            layout, stale = merge_layout(current["layout"], body.changes, edited)
            rev = current["rev"]
            if layout != current["layout"]:
                rev += 1
                c.execute("UPDATE workout_sessions SET layout=?, rev=?, updated_at=? WHERE id=?",
                          (json.dumps(layout, ensure_ascii=False), rev, now_iso(), sid))
        return {"ok": True, "rev": rev, "stale": stale}

    @r.delete("/workout-sessions/{sid}", dependencies=writes)
    def delete_session(sid: str):
        """Eliminazione logica: i dati restano nel DB (recuperabili) ma escono da liste e grafici."""
        with connect(settings.db_path) as c, transaction(c):
            get_one(c, sid)
            c.execute("UPDATE workout_sessions SET deleted_at=?, updated_at=? WHERE id=?",
                      (now_iso(), now_iso(), sid))
        return {"ok": True}

    def _saved_set(c: sqlite3.Connection, sid: str, exercise_id: str, set_index: int) -> sqlite3.Row | None:
        c.row_factory = sqlite3.Row
        return c.execute("SELECT logged_at, updated_at, set_id, rev, completed, note FROM set_logs"
                         " WHERE session_id=? AND exercise_id=? AND set_index=?", (sid, exercise_id, set_index)).fetchone()

    def _set_time(c: sqlite3.Connection, sid: str, exercise_id: str, set_index: int) -> str | None:
        """Ultima modifica della serie (prima della 1.29 era `logged_at`, riscritto a ogni modifica)."""
        row = _saved_set(c, sid, exercise_id, set_index)
        return (row["updated_at"] or row["logged_at"]) if row else None

    def _deleted_time(c: sqlite3.Connection, sid: str, exercise_id: str, set_index: int) -> str | None:
        """Quando la serie è stata eliminata l'ultima volta (segno in `set_tombstones`), o None."""
        row = c.execute("SELECT deleted_at FROM set_tombstones WHERE session_id=? AND exercise_id=? AND set_index=?",
                        (sid, exercise_id, set_index)).fetchone()
        return row[0] if row else None

    def _mark_deleted(c: sqlite3.Connection, sid: str, exercise_id: str, set_index: int, edited: str) -> None:
        """Ricorda l'eliminazione: senza questo segno un PUT rimasto in coda su un dispositivo offline, fatto
        PRIMA dell'eliminazione, ricreerebbe la serie. Il segno non torna mai indietro nel tempo e resta
        anche se la serie viene poi registrata di nuovo (a quel punto la protegge il suo `logged_at`)."""
        if not c.execute("SELECT 1 FROM workout_sessions WHERE id=?", (sid,)).fetchone():
            return
        if is_stale(_deleted_time(c, sid, exercise_id, set_index), edited):
            return
        c.execute(
            "INSERT INTO set_tombstones (session_id, exercise_id, set_index, deleted_at) VALUES (?, ?, ?, ?)"
            " ON CONFLICT(session_id, exercise_id, set_index) DO UPDATE SET deleted_at=excluded.deleted_at",
            (sid, exercise_id, set_index, edited),
        )

    def check_slot(sid: str, exercise_id: str, set_index: int) -> None:
        if not (1 <= set_index <= 50) or not exercise_id.replace("-", "").replace("_", "").isalnum():
            raise HTTPException(status_code=422, detail="Serie non valida")

    @r.put("/workout-sessions/{sid}/sets/{exercise_id}/{set_index}", dependencies=writes)
    def put_set(sid: str, exercise_id: str, set_index: int, body: SetLogPut, edited: str = Depends(edit_time)):
        check_slot(sid, exercise_id, set_index)
        with connect(settings.db_path) as c, transaction(c):
            get_one(c, sid)
            if (is_stale(_set_time(c, sid, exercise_id, set_index), edited)
                    or is_stale(_deleted_time(c, sid, exercise_id, set_index), edited)):
                return STALE  # più vecchia della serie salvata, oppure della sua eliminazione
            saved = _saved_set(c, sid, exercise_id, set_index)
            # D-101: il momento della registrazione non cambia con una correzione. Lo manda il dispositivo (la coda
            # tiene solo l'ultima modifica di una serie); altrimenti resta quello salvato, o vale questa modifica.
            # Una serie segnata di nuovo dopo essere stata tolta dalle completate prende il nuovo momento.
            recompleted = saved is not None and not saved["completed"] and body.completed
            logged = body.logged_at or (saved["logged_at"] if saved and not recompleted else edited)
            set_id = saved["set_id"] if saved else body.set_id or f"{exercise_id}.{set_index}"
            rev = saved["rev"] + 1 if saved else 1
            note = body.note if body.note is not None else (saved["note"] if saved else "")
            c.execute(
                "INSERT INTO set_logs (session_id, exercise_id, set_index, kg, reps, rir, completed, kind, logged_at,"
                " set_id, performed_at, time_basis, updated_at, rev, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(session_id, exercise_id, set_index) DO UPDATE SET"
                " kg=excluded.kg, reps=excluded.reps, rir=excluded.rir, completed=excluded.completed, kind=excluded.kind,"
                " logged_at=excluded.logged_at, performed_at=excluded.performed_at, time_basis=excluded.time_basis,"
                " updated_at=excluded.updated_at, rev=excluded.rev, note=excluded.note",
                (sid, exercise_id, set_index, body.kg, body.reps, body.rir, int(body.completed), body.kind, logged,
                 set_id, body.performed_at, body.time_basis, edited, rev, note),
            )
            c.execute("UPDATE workout_sessions SET updated_at=?, rev=rev+1 WHERE id=?", (now_iso(), sid))
        return {"ok": True, "set_id": set_id, "rev": rev}

    @r.delete("/workout-sessions/{sid}/sets/{exercise_id}/{set_index}", dependencies=writes)
    def delete_set(sid: str, exercise_id: str, set_index: int, edited: str = Depends(edit_time)):
        check_slot(sid, exercise_id, set_index)
        with connect(settings.db_path) as c, transaction(c):
            if is_stale(_set_time(c, sid, exercise_id, set_index), edited):
                return STALE
            _mark_deleted(c, sid, exercise_id, set_index, edited)
            c.execute("DELETE FROM set_logs WHERE session_id=? AND exercise_id=? AND set_index=?",
                      (sid, exercise_id, set_index))
            c.execute("UPDATE workout_sessions SET rev=rev+1 WHERE id=?", (sid,))
        return {"ok": True}

    return r
