import sqlite3
from datetime import date, datetime, timedelta

import pytest

from app import daily
from app.migrations import default_reminders
from app.workouts import TZ

from .conftest import put_legacy

# Funzioni legacy (pasti, promemoria della routine): partono dai dati di un'installazione esistente.
pytestmark = pytest.mark.usefixtures("legacy_db")

MON = "2026-11-09"  # lunedì: giorno palestra A


def test_default_reminders_cover_routine(auth_client):
    items = auth_client.get("/api/v1/reminders").json()["items"]
    assert len(items) == len(default_reminders())
    monday = [(i["time"], i["action"]) for i in items if i["weekday"] == 0]
    assert ("18:30", "log_meal") in monday and ("19:15", "start_workout") in monday and ("22:30", "log_meal") in monday
    assert any(i["action"] == "log_weight" for i in items)
    assert any(i["action"] == "open_shopping" and i["weekday"] == 6 for i in items)


def test_agenda_states_and_auto_completion(auth_client, settings):
    ag = auth_client.get(f"/api/v1/agenda?date={MON}").json()["items"]
    assert all(i["state"] == "pending" for i in ag)
    pre = next(i for i in ag if i["slot"] == "pre_workout")
    # un pasto registrato (da una versione precedente: legacy) completa il promemoria
    put_legacy(settings.db_path, "meal_logs", id="m1", date=MON, slot="pre_workout", description="Banana")
    # la palestra si completa avviando la seduta
    auth_client.post("/api/v1/workout-sessions", json={"id": "s1", "routine": "A", "week": 1, "date": MON})
    ag = {i["id"]: i for i in auth_client.get(f"/api/v1/agenda?date={MON}").json()["items"]}
    assert ag[pre["id"]]["state"] == "done" and ag[pre["id"]]["detail"] == "Banana"
    assert next(i for i in ag.values() if i["action"] == "start_workout")["state"] == "done"


def test_skipped_meal_and_ack(auth_client, settings):
    ag = auth_client.get(f"/api/v1/agenda?date={MON}").json()["items"]
    lunch = next(i for i in ag if i["slot"] == "lunch")
    sleep = next(i for i in ag if i["kind"] == "sleep")
    put_legacy(settings.db_path, "meal_logs", id="m2", date=MON, slot="lunch", status="skipped")
    assert auth_client.put(f"/api/v1/reminders/{sleep['id']}/ack", json={"date": MON, "status": "dismissed"}).status_code == 200
    ag = {i["id"]: i for i in auth_client.get(f"/api/v1/agenda?date={MON}").json()["items"]}
    assert ag[lunch["id"]]["state"] == "skipped" and ag[sleep["id"]]["state"] == "skipped"


def test_snooze_moves_due_time(auth_client, settings):
    d = datetime.now(TZ).date()
    item = auth_client.get(f"/api/v1/agenda?date={d}").json()["items"][0]
    r = auth_client.put(f"/api/v1/reminders/{item['id']}/ack", json={"date": d.isoformat(), "status": "snoozed", "snooze_minutes": 30})
    assert r.json()["snooze_until"]
    with sqlite3.connect(settings.db_path) as c:
        now = datetime.now(TZ)
        later = daily.agenda_for(c, d, now)
        snoozed = next(i for i in later if i["id"] == item["id"])
        assert snoozed["state"] == "snoozed" and not snoozed["due"]
        expired = daily.agenda_for(c, d, now + timedelta(minutes=31))
        assert next(i for i in expired if i["id"] == item["id"])["state"] == "pending"


def test_due_flag_depends_on_time(settings, auth_client):
    with sqlite3.connect(settings.db_path) as c:
        morning = daily.agenda_for(c, date(2026, 11, 9), datetime(2026, 11, 9, 13, 30, tzinfo=TZ))
        due = {i["time"]: i["due"] for i in morning}
        assert due["13:00"] is True and due["18:30"] is False


def test_reminder_crud_and_validation(auth_client):
    body = {"weekday": 2, "time": "07:45", "kind": "custom", "title": "Prepara la borsa", "action": "none"}
    assert auth_client.put("/api/v1/reminders/custom-1", json=body).status_code == 200
    assert auth_client.put("/api/v1/reminders/custom-1", json={**body, "time": "25:00"}).status_code == 422
    assert auth_client.put("/api/v1/reminders/custom-2", json={**body, "action": "log_meal"}).status_code == 422
    assert auth_client.put("/api/v1/reminders/custom-1", json={**body, "enabled": False}).status_code == 200
    ag = auth_client.get("/api/v1/agenda?date=2026-11-11").json()["items"]
    assert all(i["id"] != "custom-1" for i in ag), "i promemoria disattivati non compaiono"
    assert auth_client.delete("/api/v1/reminders/custom-1").status_code == 200


def test_weekly_summary(auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="a", date=MON, slot="lunch", kcal=550, protein_g=20, nutrition_source="estimate")
    put_legacy(settings.db_path, "meal_logs", id="b", date=MON, slot="dinner", kcal=300, protein_g=23, nutrition_source="estimate")
    put_legacy(settings.db_path, "meal_logs", id="c", date=MON, slot="snack", description="senza valori")
    auth_client.post("/api/v1/workout-sessions", json={"id": "s1", "routine": "A", "week": 1, "date": MON})
    auth_client.put("/api/v1/workout-sessions/s1/sets/a1/1", json={"kg": 40, "reps": 10})
    auth_client.patch("/api/v1/workout-sessions/s1", json={"status": "done"})
    w = auth_client.get(f"/api/v1/weekly-summary?week_start=2026-11-11").json()
    assert w["week_start"] == MON
    mon = w["days"][0]
    assert mon["kcal_estimate"] == 850 and mon["protein_estimate_g"] == 43 and mon["meals_without_values"] == 1
    assert mon["meals_eaten"] == 3 and mon["meals_expected"] == 3
    assert mon["workouts"] == [{"routine": "A", "sets_done": 1, "sets_planned": 17}]
    t = w["totals"]
    assert t["workouts_done"] == 1 and t["workouts_planned"] == 3 and t["sets_done"] == 1 and t["days_with_values"] == 1
    assert "stime" in w["estimate_note"]


def test_backup_v3_roundtrip_includes_meals_and_reminders(auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="a", date=MON, slot="lunch")
    auth_client.put("/api/v1/reminders/r0-1300-meal", json={"weekday": 0, "time": "13:15", "kind": "meal",
                                                            "slot": "lunch", "title": "Pranzo", "action": "log_meal"})
    b = auth_client.get("/api/backup").json()
    assert b["format"] == "fitweek-backup-v5" and len(b["meal_logs"]) == 1 and b["reminders"]
    put_legacy(settings.db_path, "meal_logs", id="a", date=MON, slot="lunch", deleted_at=MON)
    assert auth_client.post("/api/v1/restore", json=b).status_code == 200
    assert len(auth_client.get(f"/api/v1/meal-logs?from={MON}&to={MON}").json()["items"]) == 1
    r = next(x for x in auth_client.get("/api/v1/reminders").json()["items"] if x["id"] == "r0-1300-meal")
    assert r["time"] == "13:15"


def test_restore_v2_keeps_meal_tables(auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="a", date=MON, slot="lunch")
    b = auth_client.get("/api/backup").json()
    v2 = {k: b[k] for k in ("version", "data", "workout_sessions")} | {"format": "fitweek-backup-v2"}
    assert auth_client.post("/api/v1/restore", json=v2).status_code == 200
    assert len(auth_client.get(f"/api/v1/meal-logs?from={MON}&to={MON}").json()["items"]) == 1


def test_weekly_summary_counts_a_day_redone_once(auth_client):
    """D-092: la stessa giornata registrata due volte lo stesso giorno (una seduta riscritta) conta una volta,
    con le serie della seduta più completa; una giornata diversa lo stesso giorno conta a parte."""
    for sid, routine, n in [("r1", "A", 1), ("r2", "A", 2), ("r3", "A", 0), ("r4", "B", 1)]:
        auth_client.post("/api/v1/workout-sessions", json={"id": sid, "routine": routine, "week": 1, "date": MON})
        for i in range(1, n + 1):
            auth_client.put(f"/api/v1/workout-sessions/{sid}/sets/a1/{i}", json={"kg": 40, "reps": 10})
        auth_client.patch(f"/api/v1/workout-sessions/{sid}", json={"status": "done"})
    w = auth_client.get("/api/v1/weekly-summary?week_start=2026-11-11").json()
    assert sorted((x["routine"], x["sets_done"]) for x in w["days"][0]["workouts"]) == [("A", 2), ("B", 1)]
    assert w["totals"]["workouts_done"] == 2 and w["totals"]["sets_done"] == 3


def test_weekly_summary_deload_week_halves_planned_sets(auth_client):
    """Settimana di scarico (D-111): le serie previste sono la metà, per eccesso; uguale a weekSets in constants.js."""
    from math import ceil
    state = auth_client.get("/api/state").json()
    data = state["data"]
    data["routines"]["A"] = [{"id": "d1", "name": "Panca", "reps": "8", "sets": [3] * 8, "video": ""},
                             {"id": "d2", "name": "Rematore", "reps": "8", "sets": [4] * 8, "video": ""}]
    week = auth_client.get("/api/v1/weekly-summary?week_start=2026-11-11").json()["program_week"]
    data["deloadWeeks"] = [week]
    assert auth_client.put("/api/state", json=state).status_code == 200
    auth_client.post("/api/v1/workout-sessions", json={"id": "s1", "routine": "A", "week": week, "date": MON})
    auth_client.patch("/api/v1/workout-sessions/s1", json={"status": "done"})
    w = auth_client.get("/api/v1/weekly-summary?week_start=2026-11-11").json()
    assert w["days"][0]["workouts"][0]["sets_planned"] == ceil(3 / 2) + ceil(4 / 2)
    data["deloadWeeks"] = []
    assert auth_client.put("/api/state", json=auth_client.get("/api/state").json() | {"data": data}).status_code == 200
    w = auth_client.get("/api/v1/weekly-summary?week_start=2026-11-11").json()
    assert w["days"][0]["workouts"][0]["sets_planned"] == 3 + 4
    bad = auth_client.get("/api/state").json()
    bad["data"]["deloadWeeks"] = [0]
    assert auth_client.put("/api/state", json=bad).status_code == 422
