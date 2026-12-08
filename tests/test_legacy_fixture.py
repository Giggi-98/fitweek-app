"""Fixture di migrazione (piano di evoluzione, F0): l'archivio legacy sintetico entra in una installazione 1.22 e
ne esce dal backup senza perdite. È la base su cui la migrazione di F2 dovrà dimostrare la stessa fedeltà."""
import pytest

from tests import legacy_fixture

pytestmark = pytest.mark.usefixtures("legacy_db")  # l'archivio è quello di un'installazione 1.22, con la scheda A/B/C


def _restore_and_export(auth_client):
    seed = auth_client.get("/api/backup").json()["data"]
    doc = legacy_fixture.build(seed)
    r = auth_client.post("/api/v1/restore", json=doc)
    assert r.status_code == 200, r.text
    return doc, auth_client.get("/api/backup").json()


def _sets(session):
    return sorted((s["exercise_id"], s["set_index"], s["kg"], s["reps"], s["rir"], s["completed"], s["kind"])
                  for s in session["sets"])


def test_fixture_round_trip_keeps_every_session_and_set(auth_client):
    doc, out = _restore_and_export(auth_client)
    sent = {s["id"]: s for s in doc["workout_sessions"]}
    got = {s["id"]: s for s in out["workout_sessions"]}
    assert len(sent) == legacy_fixture.SESSIONS > 200
    assert got.keys() == sent.keys()
    for sid, s in sent.items():
        assert _sets(got[sid]) == _sets(s), sid
        assert (got[sid]["date"], got[sid]["routine"], got[sid]["week"], got[sid]["status"], got[sid]["notes"]) == \
               (s["date"], s["routine"], s["week"], s["status"], s["notes"])
    assert got[f"s{legacy_fixture.SESSIONS - 1:04d}"]["heart"]["curve"] == [[0, 95, 101], [30, 120, 131]]


def test_fixture_covers_the_risky_cases(auth_client):
    doc, out = _restore_and_export(auth_client)
    sessions = out["workout_sessions"]
    days = sorted(s["date"] for s in sessions)
    assert (legacy_fixture.date.fromisoformat(days[-1]) - legacy_fixture.date.fromisoformat(days[0])).days > 60
    kinds = {s["kind"] for x in sessions for s in x["sets"]}
    assert kinds == {"normal", "warmup", "drop", "failure"}
    assert any(s["kg"] is None for x in sessions for s in x["sets"])
    assert any(not s["completed"] for x in sessions for s in x["sets"])
    # esercizio non più in scheda: si ritrova solo nell'archivio, ma le sue serie restano
    routines = out["data"]["routines"]
    assert all(e["id"] != "x-old-row" for day in routines.values() for e in day)
    assert [e["id"] for e in out["data"]["exerciseArchive"]] == ["x-old-row"]
    assert any(s["exercise_id"] == "x-old-row" for x in sessions for s in x["sets"])
    # progressioni della scheda personale da conservare esattamente (§9.4)
    by_id = {e["id"]: e for day in routines.values() for e in day}
    assert by_id["b6"]["sets"] == [3, 3, 3, 3, 4, 4, 4, 4]
    assert by_id["c5"]["sets"] == [5, 5, 5, 5, 5, 5, 6, 6]
    # domini alimentari presenti: il nuovo prodotto non li importa ma non deve perderli
    for domain in ("meal_logs", "meal_templates", "grocery_spend"):
        assert out[domain], domain
    assert out["data"]["groceries"] and out["data"]["inventory"]
