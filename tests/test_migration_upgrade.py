"""Aggiornamento di un'installazione esistente (incarico 01 §7): l'archivio legacy di 260 sedute scritto con lo
schema 16 (prima di tempi e id delle serie) passa per le migrazioni 17 e 18 senza perdere sedute, serie o dati
alimentari; poi esce dal backup ed entra in un server vuoto con l'importazione di un telefono (D-105)."""
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import migrations
from app.main import create_app
from tests import legacy_fixture
from tests.conftest import PASSWORD, db_state, make_settings, put_legacy


def _columns(c, table):
    return [r[1] for r in c.execute(f"PRAGMA table_info({table})")]


def _write_old(db, doc):
    """Le sedute del file scritte come le avrebbe lasciate la 1.28: solo le colonne che lo schema 16 ha."""
    c = sqlite3.connect(db)
    s_cols, x_cols = _columns(c, "workout_sessions"), _columns(c, "set_logs")
    assert "set_id" not in x_cols and "layout" not in s_cols, "il DB di partenza è davvero allo schema 16"
    for s in doc["workout_sessions"]:
        row = {k: (json.dumps(v) if k == "plan" and v else v) for k, v in s.items() if k in s_cols}
        c.execute(f"INSERT INTO workout_sessions ({','.join(row)}) VALUES ({','.join('?' * len(row))})", tuple(row.values()))
        for x in s["sets"]:
            r = {k: v for k, v in {**x, "session_id": s["id"]}.items() if k in x_cols}
            c.execute(f"INSERT INTO set_logs ({','.join(r)}) VALUES ({','.join('?' * len(r))})", tuple(r.values()))
    v = c.execute("SELECT version FROM app_state").fetchone()[0]
    c.execute("UPDATE app_state SET version=?, json=?", (v + 1, json.dumps(doc["data"])))
    c.commit()
    c.close()


@pytest.fixture
def upgraded(tmp_path, monkeypatch, legacy_db, settings):
    monkeypatch.setattr(migrations, "MIGRATIONS", migrations.MIGRATIONS[:16])
    create_app(settings)  # installazione 1.28: migrazioni fino alla 16 (il codice di oggi non la sa servire)
    doc = legacy_fixture.build(db_state(settings.db_path)[1])
    _write_old(settings.db_path, doc)
    put_legacy(settings.db_path, "meal_logs", id="m-old", date="2026-01-05", slot="lunch", kcal=600)
    monkeypatch.undo()
    new = TestClient(create_app(settings))  # aggiornamento: migrazioni 17 e 18
    new.post("/api/login", json={"password": PASSWORD})
    return doc, new


def test_upgrade_keeps_every_session_and_set_and_gives_sets_an_identity(upgraded, settings):
    doc, client = upgraded
    out = client.get("/api/backup").json()
    sent = {s["id"]: s for s in doc["workout_sessions"]}
    got = {s["id"]: s for s in out["workout_sessions"]}
    assert len(got) == legacy_fixture.SESSIONS > 200 and got.keys() == sent.keys()
    for sid, s in sent.items():
        old = sorted((x["exercise_id"], x["set_index"], x["kg"], x["reps"], x["kind"], x["logged_at"]) for x in s["sets"])
        new = sorted((x["exercise_id"], x["set_index"], x["kg"], x["reps"], x["kind"], x["logged_at"]) for x in got[sid]["sets"])
        assert new == old, sid
        for x in got[sid]["sets"]:  # migrazione 17: id stabile e tempi
            assert (x["set_id"], x["time_basis"], x["updated_at"], x["rev"]) == (f"{x['exercise_id']}.{x['set_index']}", "logged", x["logged_at"], 1)
    assert out["meal_logs"][0]["id"] == "m-old", "i dati alimentari legacy restano (D-049)"
    c = sqlite3.connect(settings.db_path)
    assert max(r[0] for r in c.execute("SELECT version FROM schema_migrations")) == migrations.MIGRATIONS[-1][0]
    assert c.execute("SELECT value FROM server_meta WHERE key='generation'").fetchone()[0] == "1"
    c.close()


def test_upgraded_archive_moves_into_an_empty_server_as_it_is(upgraded, tmp_path):
    _, client = upgraded
    backup = client.get("/api/backup").json()
    target = TestClient(create_app(make_settings(tmp_path / "other")))
    target.post("/api/login", json={"password": PASSWORD})
    r = target.post("/api/v1/sync/import", json={"import_id": "legacy-1", "backup": backup})
    assert r.status_code == 200, r.text[:300]
    moved = target.get("/api/backup").json()
    key = lambda b: sorted((s["id"], s["rev"], x["set_id"], x["kg"], x["reps"]) for s in b["workout_sessions"] for x in s["sets"])
    assert key(moved) == key(backup)
    content = lambda rows: [{k: v for k, v in r.items() if k != "updated_at"} for r in rows]  # il ripristino lo riscrive
    assert content(moved["meal_logs"]) == content(backup["meal_logs"])
