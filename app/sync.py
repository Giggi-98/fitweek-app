"""Server facoltativo (D-105): chi è questo server e l'importazione dei dati di un telefono usato senza server.

- `GET /api/v1/sync/info`: identità (`server_id`, che non dipende dall'indirizzo), generazione (cambia con un
  ripristino), versioni dei contratti, e se il server è vuoto.
- `POST /api/v1/sync/import`: il backup del telefono entra in un server vuoto, in una transazione che ricontrolla
  "vuoto" (può essere cambiato dopo l'anteprima). La stessa importazione ripetuta (stesso `import_id`) non scrive
  di nuovo: un nuovo tentativo dopo una risposta persa non duplica e non annulla le modifiche fatte dopo.
- `POST /api/v1/sync/import/{id}/catch-up`: ciò che il telefono ha cambiato mentre il trasferimento era in corso.
  Una seduta (o lo stato) entra solo se il server non l'ha cambiata dopo l'importazione: la revisione sul server
  è ancora quella che il telefono aveva mandato. Altrimenti è un conflitto, restituito: per una seduta la versione
  del telefono resta accanto come copia (`source = "conflict"`), per lo stato vale quello del server.
"""
import hashlib
import json
import sqlite3
from typing import Callable, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import APP_VERSION
from .config import Settings
from .db import connect, transaction
from .migrations import MIGRATIONS
from .schemas import AppState, BackupRestore, BackupSession, Id, SavedProgram
from .security import check_origin
from .workouts import now_iso

PROTOCOL = 1  # forma di info/import; cambia solo se un telefono più vecchio non può più capirla

# Tabelle con dati dell'utente oltre a stato e sedute (i dati alimentari legacy sono dati dell'utente: D-049).
USER_TABLES = {
    "sleep_logs": "deleted_at IS NULL", "exercise_notes": "1", "health_days": "1", "reminders": "1",
    "meal_logs": "deleted_at IS NULL", "meal_templates": "deleted_at IS NULL", "foods": "deleted_at IS NULL", "grocery_spend": "1",
}


class ImportBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    import_id: Id
    backup: BackupRestore
    merge: bool = False  # server con dati: si uniscono (D-106)
    extra_programs: list[SavedProgram] = Field(default_factory=list, max_length=21)  # programmi del telefono


class CatchUpBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sessions: list[BackupSession] = Field(default_factory=list, max_length=1000)
    deleted: list[Id] = Field(default_factory=list, max_length=1000)  # sedute eliminate sul telefono nel frattempo
    base_revs: dict[str, int] = Field(default_factory=dict, max_length=2000)  # id → rev mandata con l'importazione
    state: Optional[AppState] = None
    state_base: Optional[int] = None  # versione dello stato restituita dall'importazione


def meta(c: sqlite3.Connection, key: str) -> str:
    return c.execute("SELECT value FROM server_meta WHERE key=?", (key,)).fetchone()[0]


def bump_generation(c: sqlite3.Connection) -> None:
    c.execute("UPDATE server_meta SET value = CAST(value AS INTEGER) + 1 WHERE key='generation'")


def user_data(c: sqlite3.Connection) -> list[str]:
    """Cosa c'è di dati dell'utente (vuoto = server vuoto): un server appena creato non ha nulla; uno con un
    programma, una misura, una seduta, una notte o un promemoria non lo è più."""
    found = []
    if c.execute("SELECT 1 FROM workout_sessions WHERE deleted_at IS NULL LIMIT 1").fetchone():
        found.append("sedute")
    state = json.loads(c.execute("SELECT json FROM app_state WHERE id=1").fetchone()[0])
    if any(state.get("routines", {}).values()) or state.get("programs") or state.get("exerciseArchive"):
        found.append("programmi")
    if state.get("weights"):
        found.append("pesate")
    if (state.get("profile") or {}).get("name"):
        found.append("profilo")
    for table, where in USER_TABLES.items():
        if c.execute(f"SELECT 1 FROM {table} WHERE {where} LIMIT 1").fetchone():
            found.append(table)
    return found


MAX_PROGRAMS = 20  # come SavedProgram in AppState.programs


def conflict_copy_id(s: BackupSession) -> str:
    """Id della copia del telefono di una seduta in conflitto: sempre lo stesso per la stessa versione, così
    un'unione ripetuta non la duplica."""
    tag = hashlib.sha1(f"{s.rev}|{s.updated_at}".encode()).hexdigest()[:8]
    return f"{s.id[:52]}-c{tag}"


def merge_phone(c: sqlite3.Connection, body: ImportBody, write_backup: Callable, insert_session: Callable) -> dict:
    """Unione con un server che ha già dati (D-106). Senza una revisione comune non si sa chi ha cambiato cosa:
    - seduta assente → entra; uguale (stessa revisione e orario) → nulla; diversa → restano tutte e due, quella del
      telefono come copia con `source = "conflict"`, e il conflitto torna nella risposta;
    - stato del server: resta com'è (programma in uso, profilo, scelte); i programmi del telefono si aggiungono tra i
      salvati se non ci sono già; le pesate con id nuovo si aggiungono;
    - note, notti, dati dell'orologio, promemoria: entrano solo quelli che il server non ha.
    I dati alimentari legacy del server non si toccano e quelli del telefono non entrano (D-049)."""
    b = body.backup
    added, conflicts = 0, []
    for s in b.workout_sessions:
        row = c.execute("SELECT rev, updated_at FROM workout_sessions WHERE id=?", (s.id,)).fetchone()
        if row and (row[0], row[1]) == (s.rev, s.updated_at):
            continue
        if not row:
            insert_session(c, s.model_dump())
            added += 1
            continue
        copy = conflict_copy_id(s)
        if not c.execute("SELECT 1 FROM workout_sessions WHERE id=?", (copy,)).fetchone():
            insert_session(c, {**s.model_dump(), "id": copy, "source": "conflict"})
        conflicts.append({"id": s.id, "copy": copy})
    version, raw = c.execute("SELECT version, json FROM app_state WHERE id=1").fetchone()
    state = json.loads(raw)
    known = {p["id"] for p in state.get("programs", [])} | {state.get("programId")}
    programs = [p.model_dump(mode="json", exclude_none=True) for p in body.extra_programs if p.id not in known]
    room = MAX_PROGRAMS - len(state.get("programs", []))
    state["programs"] = [*state.get("programs", []), *programs[:room]]
    weights = {w["id"] for w in state.get("weights", [])}
    state["weights"] = [*state.get("weights", []), *[w.model_dump(mode="json") for w in b.data.weights if w.id not in weights]]
    c.execute("UPDATE app_state SET version=?, json=? WHERE id=1", (version + 1, json.dumps(state, ensure_ascii=False)))

    def absent(rows, table, key, attr):
        have = {r[0] for r in c.execute(f"SELECT {key} FROM {table}")}
        return None if rows is None else [r for r in rows if getattr(r, attr) not in have]
    rest = b.model_copy(update={
        "workout_sessions": [], "meal_templates": None, "meal_logs": None, "foods": None, "grocery_spend": None,
        "sleep_logs": absent(b.sleep_logs, "sleep_logs", "date", "date"),
        "exercise_notes": absent(b.exercise_notes, "exercise_notes", "exercise_id", "exercise_id"),
        "health_days": absent(b.health_days, "health_days", "date", "date"),
        "reminders": absent(b.reminders, "reminders", "id", "id"),
    })
    write_backup(c, rest, replace=False)
    return {"sessions": added, "version": version + 1, "conflicts": conflicts,
            "programs_not_added": [p["name"] for p in programs[room:]]}


def build_router(settings: Settings, require_session: Callable, write_backup: Callable, insert_session: Callable) -> APIRouter:
    r = APIRouter(prefix="/api/v1/sync", dependencies=[Depends(require_session)])

    @r.get("/info")
    def info():
        with connect(settings.db_path) as c:
            found = user_data(c)
            return {"server_id": meta(c, "server_id"), "generation": int(meta(c, "generation")), "protocol": PROTOCOL,
                    "schema": MIGRATIONS[-1][0], "app_version": APP_VERSION, "empty": not found, "contains": found}

    @r.post("/import", dependencies=[Depends(check_origin)])
    def import_phone(body: ImportBody):
        with connect(settings.db_path) as c:
            try:
                with transaction(c):
                    done = c.execute("SELECT sessions, state_version FROM sync_imports WHERE import_id=?",
                                     (body.import_id,)).fetchone()
                    if done:  # risposta persa e richiesta ripetuta: stesso esito, nessuna scrittura
                        return {"ok": True, "already": True, "sessions": done[0], "version": done[1],
                                "server_id": meta(c, "server_id"), "generation": int(meta(c, "generation"))}
                    found = user_data(c)
                    if found and not body.merge:
                        raise HTTPException(409, f"Il server non è vuoto: contiene {', '.join(found)}")
                    if found:
                        out = {**merge_phone(c, body, write_backup, insert_session), "merged": True}
                    else:
                        version, _, count = write_backup(c, body.backup)
                        out = {"sessions": count, "version": version, "conflicts": [], "merged": False}
                    c.execute("INSERT INTO sync_imports VALUES (?, ?, ?, ?)", (body.import_id, now_iso(), out["sessions"], out["version"]))
                    return {"ok": True, "already": False, **out,
                            "server_id": meta(c, "server_id"), "generation": int(meta(c, "generation"))}
            except sqlite3.IntegrityError as e:
                raise HTTPException(422, f"dati non validi: {e}") from e

    @r.post("/import/{import_id}/catch-up", dependencies=[Depends(check_origin)])
    def catch_up(import_id: str, body: CatchUpBody):
        with connect(settings.db_path) as c, transaction(c):
            if not c.execute("SELECT 1 FROM sync_imports WHERE import_id=?", (import_id,)).fetchone():
                raise HTTPException(404, "Importazione sconosciuta")
            applied, conflicts = [], []
            for s in body.sessions:
                row = c.execute("SELECT rev FROM workout_sessions WHERE id=?", (s.id,)).fetchone()
                if row and row[0] != body.base_revs.get(s.id):  # cambiata anche sul server: restano tutte e due
                    copy = conflict_copy_id(s)
                    if not c.execute("SELECT 1 FROM workout_sessions WHERE id=?", (copy,)).fetchone():
                        insert_session(c, {**s.model_dump(), "id": copy, "source": "conflict"})
                    conflicts.append(s.id)
                    continue
                c.execute("DELETE FROM set_logs WHERE session_id=?", (s.id,))
                c.execute("DELETE FROM workout_heart WHERE session_id=?", (s.id,))
                insert_session(c, s.model_dump())
                applied.append(s.id)
            for sid in body.deleted:
                row = c.execute("SELECT rev FROM workout_sessions WHERE id=? AND deleted_at IS NULL", (sid,)).fetchone()
                if row and row[0] != body.base_revs.get(sid):
                    conflicts.append(sid)
                elif row:
                    c.execute("UPDATE workout_sessions SET deleted_at=?, updated_at=?, rev=rev+1 WHERE id=?", (now_iso(), now_iso(), sid))
                    applied.append(sid)
            state = "unchanged"
            if body.state is not None:
                version = c.execute("SELECT version FROM app_state WHERE id=1").fetchone()[0]
                if version != body.state_base:
                    state = "conflict"
                else:
                    c.execute("UPDATE app_state SET version=?, json=? WHERE id=1",
                              (version + 1, json.dumps(body.state.model_dump(mode="json"), ensure_ascii=False)))
                    state = "applied"
            return {"ok": True, "applied": applied, "conflicts": conflicts, "state": state}

    return r
