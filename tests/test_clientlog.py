"""Diario dell'app (D-067): voci salvate e rilette, limiti, pulizia automatica, migrazione 16 additiva."""
import sqlite3
from datetime import datetime, timedelta, timezone

from app import clientlog
from app.db import connect, transaction
from app.migrations import MIGRATIONS, run_migrations

ENTRY = {"at": "2026-12-09T18:00:00.000Z", "level": "error", "source": "js", "message": "x is undefined", "detail": "main.js:10:5"}
BATCH = {"client_id": "tel-1", "app_version": "1.25.9", "platform": "app", "entries": [ENTRY, {**ENTRY, "level": "info", "message": "Avvio", "detail": "", "count": 3}]}


def test_logs_are_stored_and_read_newest_first(auth_client):
    assert auth_client.post("/api/v1/client-logs", json=BATCH).json() == {"stored": 2}
    items = auth_client.get("/api/v1/client-logs").json()["items"]
    assert [(i["level"], i["message"], i["count"], i["platform"], i["client_id"]) for i in items] == [
        ("info", "Avvio", 3, "app", "tel-1"), ("error", "x is undefined", 1, "app", "tel-1")]
    assert [i["message"] for i in auth_client.get("/api/v1/client-logs?level=error").json()["items"]] == ["x is undefined"]


def test_detailed_log_batches_d117(auth_client):
    """1.40.0: livello debug (tocchi e console) e lotti fino a 500 voci, come BATCH in static/js/applog.js."""
    debug = {**ENTRY, "level": "debug", "source": "tap", "message": '"Salta oggi" m=skip'}
    assert auth_client.post("/api/v1/client-logs", json={**BATCH, "entries": [debug] * 500}).json() == {"stored": 500}
    items = auth_client.get("/api/v1/client-logs?level=debug&limit=2000").json()["items"]
    assert len(items) == 500 and items[0]["source"] == "tap"


def test_malformed_batches_are_rejected(auth_client, client):
    assert auth_client.post("/api/v1/client-logs", json={**BATCH, "entries": []}).status_code == 422
    assert auth_client.post("/api/v1/client-logs", json={**BATCH, "entries": [ENTRY] * 501}).status_code == 422
    assert auth_client.post("/api/v1/client-logs", json={**BATCH, "entries": [{**ENTRY, "message": "m" * 501}]}).status_code == 422
    assert auth_client.post("/api/v1/client-logs", json={**BATCH, "client_id": "<x>"}).status_code == 422
    assert auth_client.post("/api/v1/client-logs", json={**BATCH, "entries": [{**ENTRY, "level": "trace"}]}).status_code == 422
    auth_client.post("/api/logout")
    assert client.post("/api/v1/client-logs", json=BATCH).status_code == 401


def test_old_and_excess_logs_are_pruned(auth_client, settings, monkeypatch):
    monkeypatch.setattr(clientlog, "MAX_ROWS", 3)
    old = (datetime.now(timezone.utc) - timedelta(days=clientlog.KEEP_DAYS + 1)).isoformat()
    with connect(settings.db_path) as c, transaction(c):
        c.execute("INSERT INTO client_logs (received_at, at, client_id, app_version, platform, level, source, message)"
                  " VALUES (?, ?, 'old', '1', 'web', 'info', 'app', 'vecchia')", (old, old))
    for _ in range(3):
        auth_client.post("/api/v1/client-logs", json=BATCH)
    items = auth_client.get("/api/v1/client-logs").json()["items"]
    assert len(items) == 3 and all(i["client_id"] == "tel-1" for i in items)


def test_migration_16_only_adds_the_log_table(tmp_path):
    db = tmp_path / "m.sqlite"
    run_migrations(db, tmp_path / "b")
    c = sqlite3.connect(db)
    c.execute("DELETE FROM schema_migrations WHERE version = 16")
    c.execute("DROP TABLE client_logs")
    c.commit()
    tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    c.close()
    assert run_migrations(db, tmp_path / "b2") == len(MIGRATIONS)
    c = sqlite3.connect(db)
    assert {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")} == tables | {"client_logs"}
    assert MIGRATIONS[15][:2] == (16, "client_logs")
