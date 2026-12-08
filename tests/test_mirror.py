"""Copia per l'app autonoma (`/api/v1/sync/snapshot`), pasto collegato al promemoria e modifiche vecchie che non
sovrascrivono le più recenti sui promemoria. Pasti e spese sono legacy (D-051): si scrivono direttamente nel DB."""
import pytest

from .conftest import put_legacy

# Funzioni legacy (pasti, promemoria della routine): partono dai dati di un'installazione esistente.
pytestmark = pytest.mark.usefixtures("legacy_db")

MON = "2026-11-09"
OLD = "2026-11-09T10:00:00.000+01:00"
NEW = "2026-11-09T12:00:00.000+01:00"


def at(moment):
    return {"X-Edited-At": moment}


def test_snapshot_has_every_daily_domain(auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="m1", date=MON, slot="lunch", items=[
        {"name": "Pasta al pomodoro", "category": "primo", "kcal": 400, "protein_g": 12, "nutrition_source": "manual"}])
    put_legacy(settings.db_path, "meal_logs", id="gone", date=MON, slot="dinner", deleted_at=NEW)
    auth_client.put(f"/api/v1/sleep/{MON}", json={"bed_time": "00:10", "wake_time": "07:30"})
    auth_client.put("/api/v1/exercise-notes/a1", json={"note": "sedile 4"})
    put_legacy(settings.db_path, "grocery_spend", week_start=MON, amount=41.5)
    rid = auth_client.get("/api/v1/reminders").json()["items"][0]["id"]
    auth_client.put(f"/api/v1/reminders/{rid}/ack", json={"date": MON, "status": "dismissed"})

    snap = auth_client.get("/api/v1/sync/snapshot?days=400").json()
    assert [m["id"] for m in snap["meal_logs"]] == ["m1"]  # i pasti eliminati non viaggiano
    assert snap["meal_logs"][0]["items"][0]["protein_g"] == 12
    assert snap["reminders"] == auth_client.get("/api/v1/reminders").json()["items"]
    assert snap["foods"] == auth_client.get("/api/v1/foods").json()["items"]
    assert snap["meal_templates"] == auth_client.get("/api/v1/meal-templates").json()["items"]
    assert snap["sleep_logs"] == [{"date": MON, "bed_time": "00:10", "wake_time": "07:30", "source": "manual", "note": "",
                                  "deep_min": None, "light_min": None, "rem_min": None, "awake_min": None}]
    assert snap["exercise_notes"][0]["exercise_id"] == "a1"
    assert snap["grocery_spend"] == [{"week_start": MON, "amount": 41.5, "note": ""}]
    assert [(a["reminder_id"], a["status"]) for a in snap["reminder_acks"]] == [(rid, "dismissed")]


def test_snapshot_window_and_auth(client, auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="old", date="2020-01-01", slot="lunch", description="vecchio")
    assert auth_client.get("/api/v1/sync/snapshot").json()["meal_logs"] == []
    assert auth_client.get("/api/v1/sync/snapshot?days=3").status_code == 422
    client.cookies.clear()
    assert client.get("/api/v1/sync/snapshot").status_code == 401


def test_agenda_links_the_meal_that_closed_the_reminder(auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="m1", date=MON, slot="lunch", description="Riso")
    put_legacy(settings.db_path, "meal_logs", id="m2", date=MON, slot="pre_workout", status="skipped")
    by_slot = {i["slot"]: i for i in auth_client.get(f"/api/v1/agenda?date={MON}").json()["items"] if i["slot"]}
    assert by_slot["lunch"]["meal_id"] == "m1"
    assert by_slot["pre_workout"]["meal_id"] == "m2"
    assert by_slot["dinner"]["meal_id"] is None


REMINDER = {"weekday": 0, "time": "17:00", "kind": "custom", "title": "Acqua", "action": "none"}


def test_older_edit_does_not_overwrite_a_newer_one(auth_client):
    cases = [("/api/v1/reminders/r-x", REMINDER, "title", "/api/v1/reminders")]
    for path, body, field, listing in cases:
        rid = path.rsplit("/", 1)[1]
        assert auth_client.put(path, json={**body, field: "nuovo"}, headers=at(NEW)).json() == {"ok": True}
        assert auth_client.put(path, json={**body, field: "vecchio"}, headers=at(OLD)).json()["stale"] is True
        row = next(i for i in auth_client.get(listing).json()["items"] if i["id"] == rid)
        assert row[field] == "nuovo", path
