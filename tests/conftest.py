import json
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

PASSWORD = "test-password-123"


def make_settings(tmp_path: Path, **overrides) -> Settings:
    values = dict(
        app_password=PASSWORD,
        session_secret="s" * 40,
        cookie_secure=False,
        db_path=tmp_path / "fitweek.sqlite",
    )
    values.update(overrides)
    return Settings(**values)


@pytest.fixture
def settings(tmp_path):
    return make_settings(tmp_path)


@pytest.fixture
def client(settings):
    return TestClient(create_app(settings))


@pytest.fixture
def auth_client(client):
    r = client.post("/api/login", json={"password": PASSWORD})
    assert r.status_code == 200
    return client


def db_state(db_path: Path) -> tuple[int, dict]:
    c = sqlite3.connect(db_path)
    version, blob = c.execute("SELECT version, json FROM app_state").fetchone()
    c.close()
    return version, json.loads(blob)


@pytest.fixture
def legacy_db(settings):
    """Installazione esistente creata prima della 1.23.2: lo stato iniziale dell'autore è già nel DB, quindi le
    migrazioni la trattano come un aggiornamento e seminano promemoria, pasti abituali e catalogo (D-050).
    Da usare (con `usefixtures`, prima del client) nei test delle funzioni legacy che partono da quei dati."""
    from app.seed import legacy_initial_state

    c = sqlite3.connect(settings.db_path)
    c.execute("CREATE TABLE app_state (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, json TEXT NOT NULL)")
    c.execute("INSERT INTO app_state VALUES (1, 1, ?)", (json.dumps(legacy_initial_state()),))
    c.commit()
    c.close()
