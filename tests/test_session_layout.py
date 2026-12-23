"""Scelte della seduta salvate nella seduta (1.29.1, D-102): sostituzioni, aggiunte, salti, "Dopo", esercizi
confermati e ordine. Ogni voce ha il suo orario: due dispositivi che cambiano voci diverse non si sovrascrivono,
una modifica più vecchia della stessa voce non vince, ripetere la scrittura non cambia nulla."""
from datetime import datetime, timedelta, timezone

from .test_workouts import SID, new_session

LAYOUT = f"/api/v1/workout-sessions/{SID}/layout"


def at(**ago):
    return {"X-Edited-At": (datetime.now(timezone.utc) - timedelta(**ago)).isoformat()}


def session(c):
    return c.get(f"/api/v1/workout-sessions/{SID}").json()


def test_a_new_session_has_an_empty_layout_and_a_revision(auth_client):
    s = new_session(auth_client).json()
    assert s["layout"] == {"v": {}, "at": {}} and s["rev"] == 1


def test_changes_merge_per_entry_and_bump_the_revision(auth_client):
    new_session(auth_client)
    r = auth_client.put(LAYOUT, json={"changes": {"swapped.a2": "x9", "order": ["a3", "a1"]}}, headers=at(minutes=5))
    assert r.json() == {"ok": True, "rev": 2, "stale": []}
    auth_client.put(LAYOUT, json={"changes": {"closed.a1": True}}, headers=at(minutes=3))  # altro dispositivo
    v = session(auth_client)["layout"]["v"]
    assert v == {"swapped.a2": "x9", "order": ["a3", "a1"], "closed.a1": True}
    assert session(auth_client)["rev"] == 3


def test_reps_and_rest_for_today_are_entries_of_the_session(auth_client):
    new_session(auth_client)
    r = auth_client.put(LAYOUT, json={"changes": {"reps.a1": "6-8", "rest.a1": 150}}, headers=at(minutes=1))
    assert r.status_code == 200
    assert session(auth_client)["layout"]["v"] == {"reps.a1": "6-8", "rest.a1": 150}
    for bad in ({"reps.a1": ""}, {"rest.a1": 901}, {"rest.a1": "90"}):
        assert auth_client.put(LAYOUT, json={"changes": bad}, headers=at(minutes=2)).status_code == 422


def test_an_older_change_of_the_same_entry_is_reported_and_not_applied(auth_client):
    new_session(auth_client)
    auth_client.put(LAYOUT, json={"changes": {"closed.a1": True}}, headers=at(minutes=1))
    r = auth_client.put(LAYOUT, json={"changes": {"closed.a1": None, "later.a2": True}}, headers=at(minutes=10))
    assert r.json()["stale"] == ["closed.a1"]
    assert session(auth_client)["layout"]["v"] == {"closed.a1": True, "later.a2": True}


def test_null_removes_an_entry_and_a_retry_changes_nothing(auth_client):
    new_session(auth_client)
    h = at(minutes=2)
    auth_client.put(LAYOUT, json={"changes": {"later.a2": True}}, headers=at(minutes=4))
    auth_client.put(LAYOUT, json={"changes": {"later.a2": None}}, headers=h)
    before = session(auth_client)
    assert before["layout"]["v"] == {}
    auth_client.put(LAYOUT, json={"changes": {"later.a2": None}}, headers=h)  # la coda ripete
    assert session(auth_client)["layout"] == before["layout"]


def test_invalid_entries_are_rejected(auth_client):
    new_session(auth_client)
    for bad in ({"closed.a1": "sì"}, {"boh.a1": True}, {"extra.a1": 99}, {"order": "a1"}, {"swapped.a1": True}, {}):
        assert auth_client.put(LAYOUT, json={"changes": bad}).status_code == 422, bad
    assert auth_client.put(f"/api/v1/workout-sessions/nope/layout", json={"changes": {"closed.a1": True}}).status_code == 404


def test_backup_round_trip_keeps_the_layout(auth_client):
    new_session(auth_client)
    auth_client.put(LAYOUT, json={"changes": {"swapped.a2": "x9", "extra.a1": 1}})
    before = session(auth_client)
    assert auth_client.post("/api/v1/restore", json=auth_client.get("/api/backup").json()).status_code == 200
    after = session(auth_client)
    assert after["layout"] == before["layout"] and after["rev"] == before["rev"]


def test_set_writes_bump_the_session_revision(auth_client):
    new_session(auth_client)
    auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/1", json={"kg": 40, "reps": 10})
    auth_client.patch(f"/api/v1/workout-sessions/{SID}", json={"notes": "ok"})
    assert session(auth_client)["rev"] == 3


def test_two_open_sessions_are_both_kept_and_today_names_the_other(auth_client):
    """Due dispositivi senza rete hanno avviato una seduta ciascuno (D-106): nessuna si perde."""
    new_session(auth_client, "s-phone", d="2026-12-09")
    new_session(auth_client, "s-pc", d="2026-12-10")
    today = auth_client.get("/api/v1/today").json()
    assert today["active_session"]["id"] == "s-pc"
    assert [(x["id"], x["sets"], x["status"]) for x in today["other_open"]] == [("s-phone", [], "in_progress")]


def test_handing_over_a_session_is_a_layout_entry_with_its_time(auth_client):
    new_session(auth_client)
    put = lambda dev, at: auth_client.put(f"/api/v1/workout-sessions/{SID}/layout", json={"changes": {"owner": dev}}, headers={"X-Edited-At": at})
    put("tel-1", "2026-12-10T18:00:00.000Z")
    put("pc-1", "2026-12-10T18:05:00.000Z")
    assert put("tel-1", "2026-12-10T18:01:00.000Z").json()["stale"] == ["owner"], "un passaggio più vecchio non riprende la seduta"
    assert auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["layout"]["v"]["owner"] == "pc-1"
