"""Tempi e identità di una serie (1.29.0, D-101): correggere carico o RIR non sposta la serie nel tempo, l'orario
dichiarato di una serie inserita dopo resta con la sua attendibilità, l'id della serie non dipende dalla riga."""
import sqlite3
from datetime import datetime, timedelta, timezone

from app.migrations import MIGRATIONS, run_migrations

from .test_migrations import legacy_db
from .test_workouts import SID, new_session

SET = f"/api/v1/workout-sessions/{SID}/sets/a1/1"


def at(**ago):
    return {"X-Edited-At": (datetime.now(timezone.utc) - timedelta(**ago)).isoformat()}


def the_set(c):
    return c.get(f"/api/v1/workout-sessions/{SID}").json()["sets"][0]


def test_correcting_rir_or_load_keeps_the_moment_and_bumps_the_revision(auth_client):
    new_session(auth_client)
    assert auth_client.put(SET, json={"kg": 50, "reps": 8, "set_id": "s-1"}, headers=at(minutes=30)).json()["rev"] == 1
    first = the_set(auth_client)
    reply = auth_client.put(SET, json={"kg": 50, "reps": 8, "rir": 2, "set_id": "s-1"}, headers=at(minutes=5)).json()
    assert reply == {"ok": True, "set_id": "s-1", "rev": 2}
    after = the_set(auth_client)
    assert after["logged_at"] == first["logged_at"] and after["rir"] == 2
    assert after["updated_at"] > first["updated_at"] and after["rev"] == 2
    auth_client.put(SET, json={"kg": 52.5, "reps": 8, "rir": 2, "set_id": "s-1"})
    assert the_set(auth_client)["logged_at"] == first["logged_at"]


def test_a_queued_correction_carries_the_original_registration_time(auth_client):
    """Offline la coda tiene solo l'ultima modifica della serie: l'orario della registrazione arriva nel corpo."""
    new_session(auth_client)
    logged = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat(timespec="milliseconds")
    auth_client.put(SET, json={"kg": 50, "reps": 8, "rir": 1, "logged_at": logged}, headers=at(hours=1))
    saved = the_set(auth_client)
    assert datetime.fromisoformat(saved["logged_at"]) == datetime.fromisoformat(logged)
    assert saved["rev"] == 1


def test_a_set_added_later_keeps_its_declared_or_unknown_time(auth_client):
    new_session(auth_client)
    auth_client.put(SET, json={"kg": 40, "reps": 10, "performed_at": "2026-11-09T18:20:00+01:00", "time_basis": "declared"})
    s = the_set(auth_client)
    assert s["performed_at"] == "2026-11-09T18:20:00+01:00" and s["time_basis"] == "declared"
    auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/2", json={"kg": 40, "reps": 9, "time_basis": "unknown"})
    second = auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["sets"][1]
    assert second["time_basis"] == "unknown" and second["performed_at"] is None
    bad = auth_client.put(SET, json={"kg": 40, "reps": 10, "time_basis": "boh"})
    assert bad.status_code == 422


def test_set_id_survives_corrections_and_has_a_default(auth_client):
    new_session(auth_client)
    auth_client.put(SET, json={"kg": 40, "reps": 10})
    assert the_set(auth_client)["set_id"] == "a1.1"  # serie di un client che non manda l'id
    auth_client.put(SET, json={"kg": 41, "reps": 10, "set_id": "s-new"})
    assert the_set(auth_client)["set_id"] == "a1.1"  # l'id non cambia con una correzione


def test_backup_round_trip_keeps_set_times_and_identity(auth_client):
    new_session(auth_client)
    auth_client.put(SET, json={"kg": 40, "reps": 10, "set_id": "s-1", "performed_at": "2026-11-09T18:20:00+01:00", "time_basis": "estimated"})
    auth_client.put(SET, json={"kg": 40, "reps": 10, "rir": 3, "set_id": "s-1"})
    before = the_set(auth_client)
    backup = auth_client.get("/api/backup").json()
    assert auth_client.post("/api/v1/restore", json=backup).status_code == 200
    assert the_set(auth_client) == before


def test_migration_17_backfills_set_identity_and_times(tmp_path):
    from app.db import connect, transaction
    from app.migrations import _applied

    db = tmp_path / "f.sqlite"
    legacy_db(db)
    with connect(db) as c:  # schema 16, come l'istanza 1.28.0
        _applied(c)
        for version, name, fn in MIGRATIONS:
            if version <= 16:
                with transaction(c):
                    fn(c)
                    c.execute("INSERT INTO schema_migrations VALUES (?, ?, 'x')", (version, name))
        c.execute("INSERT INTO workout_sessions (id, routine, week, date, status, created_at, updated_at)"
                  " VALUES ('s1', 'A', 3, '2026-11-09', 'done', 't', 't')")
        c.execute("INSERT INTO set_logs (session_id, exercise_id, set_index, kg, reps, logged_at)"
                  " VALUES ('s1', 'a1', 2, 50, 8, '2026-11-09T18:00:00+01:00')")
    run_migrations(db, tmp_path / "backups")
    run_migrations(db, tmp_path / "backups")  # idempotente
    c = sqlite3.connect(db)
    row = c.execute("SELECT set_id, logged_at, updated_at, rev, time_basis, performed_at, kg FROM set_logs").fetchone()
    assert row == ("a1.2", "2026-11-09T18:00:00+01:00", "2026-11-09T18:00:00+01:00", 1, "logged", None, 50)
    c.close()


def test_set_note_is_kept_by_old_clients_cleared_with_empty_and_in_the_backup(auth_client):
    """P2.18: nota rapida per serie. Un client senza il campo (fino alla 1.33) non la cancella; "" la toglie."""
    new_session(auth_client)
    auth_client.put(SET, json={"kg": 40, "reps": 10, "note": "presa larga"})
    auth_client.put(SET, json={"kg": 42.5, "reps": 10})
    assert the_set(auth_client)["note"] == "presa larga"
    backup = auth_client.get("/api/backup").json()
    auth_client.put(SET, json={"kg": 42.5, "reps": 10, "note": ""})
    assert the_set(auth_client)["note"] == ""
    assert auth_client.post("/api/v1/restore", json=backup).status_code == 200
    assert the_set(auth_client)["note"] == "presa larga"
    assert auth_client.put(SET, json={"kg": 40, "reps": 10, "note": "x" * 201}).status_code == 422


def test_migration_19_adds_an_empty_note_to_existing_sets(tmp_path):
    db = tmp_path / "f.sqlite"
    legacy_db(db)
    run_migrations(db, tmp_path / "backups")
    with sqlite3.connect(db) as c:
        c.execute("INSERT INTO workout_sessions (id, routine, week, date, status, created_at, updated_at)"
                  " VALUES ('s1', 'A', 3, '2026-11-09', 'done', 't', 't')")
        c.execute("INSERT INTO set_logs (session_id, exercise_id, set_index, kg, reps, logged_at) VALUES ('s1', 'a1', 1, 50, 8, 't')")
        assert "note" in {r[1] for r in c.execute("PRAGMA table_info(set_logs)")}
        assert c.execute("SELECT count(*) FROM set_logs WHERE note != ''").fetchone()[0] == 0
    run_migrations(db, tmp_path / "backups")  # idempotente
