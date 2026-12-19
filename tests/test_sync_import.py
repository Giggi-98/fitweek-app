"""Collegare un telefono usato senza server a un server vuoto (1.30.0, D-105): identità del server, controllo di
"vuoto" dentro la transazione, importazione che conserva id, revisioni, orari e scelte, riprendibile senza doppioni."""
from .test_workouts import SID, new_session

PHONE_SESSION = {
    "id": "ph-1", "routine": "A", "week": 2, "date": "2026-12-01", "status": "done",
    "started_at": "2026-12-01T18:00:00.000Z", "ended_at": "2026-12-01T19:10:00.000Z", "duration_min": 70, "cardio_min": None,
    "notes": "dal telefono", "source": "app", "created_at": "2026-12-01T18:00:00.000Z", "updated_at": "2026-12-01T19:10:00.000Z",
    "plan": None, "rev": 9,
    "layout": {"v": {"closed.a1": True, "later.a2": True}, "at": {"closed.a1": "2026-12-01T18:30:00.000Z", "later.a2": "2026-12-01T18:31:00.000Z"}},
    "sets": [{"exercise_id": "a1", "set_index": 1, "kg": 60, "reps": 8, "rir": 2, "completed": True, "kind": "normal",
              "logged_at": "2026-12-01T18:10:00.000Z", "set_id": "s-abc", "performed_at": None, "time_basis": "logged",
              "updated_at": "2026-12-01T18:40:00.000Z", "rev": 3}],
    "heart": None,
}


def phone_backup(**extra):
    state = {"profile": {"name": "", "week": 1, "startDate": "2026-11-20", "gymDays": [], "notes": ""},
             "features": {"weight": False, "sleep": False, "watch": False},
             "routines": {"A": [{"id": "a1", "name": "Panca", "reps": "8", "sets": [3], "video": ""}]},
             "authorProgram": False, "rotation": True, "schedule": {},
             "workouts": [], "weights": [], "meals": {}, "groceries": [], "inventory": [], "habits": {}, "notes": [], "appVersion": 1}
    return {"format": "fitweek-backup-v5", "version": 4, "data": state, "workout_sessions": [PHONE_SESSION],
            "sleep_logs": [], "exercise_notes": [{"exercise_id": "a1", "note": "sedile 4", "updated_at": "x"}], "reminders": [], **extra}


def test_info_says_who_the_server_is_and_that_a_new_one_is_empty(auth_client):
    info = auth_client.get("/api/v1/sync/info").json()
    assert info["empty"] is True and info["generation"] == 1 and info["protocol"] == 1
    assert len(info["server_id"]) >= 16
    assert auth_client.get("/api/v1/sync/info").json()["server_id"] == info["server_id"]
    new_session(auth_client)
    assert auth_client.get("/api/v1/sync/info").json()["empty"] is False


def test_import_into_an_empty_server_keeps_ids_revisions_times_and_choices(auth_client):
    r = auth_client.post("/api/v1/sync/import", json={"import_id": "imp-1", "backup": phone_backup()})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True and body["sessions"] == 1 and body["server_id"] == auth_client.get("/api/v1/sync/info").json()["server_id"]
    s = auth_client.get("/api/v1/workout-sessions/ph-1").json()
    assert s["layout"] == PHONE_SESSION["layout"] and s["rev"] == 9 and s["notes"] == "dal telefono"
    assert s["sets"][0] | {} == {**PHONE_SESSION["sets"][0], "completed": True, "note": ""}
    assert auth_client.get("/api/state").json()["data"]["routines"]["A"][0]["name"] == "Panca"
    assert auth_client.get("/api/v1/exercise-notes").json()["items"][0]["note"] == "sedile 4"
    assert auth_client.get("/api/v1/sync/info").json()["empty"] is False


def test_a_retried_import_does_not_duplicate_or_overwrite_later_changes(auth_client):
    first_version = auth_client.post("/api/v1/sync/import", json={"import_id": "imp-1", "backup": phone_backup()}).json()["version"]
    auth_client.patch("/api/v1/workout-sessions/ph-1", json={"notes": "corretta dal PC"})
    again = auth_client.post("/api/v1/sync/import", json={"import_id": "imp-1", "backup": phone_backup()})
    assert again.status_code == 200 and again.json()["already"] is True
    assert again.json()["version"] == first_version
    assert auth_client.get("/api/v1/workout-sessions/ph-1").json()["notes"] == "corretta dal PC"
    assert len(auth_client.get("/api/v1/workout-sessions").json()["items"]) == 1


def test_a_server_with_user_data_refuses_the_import(auth_client):
    new_session(auth_client)
    r = auth_client.post("/api/v1/sync/import", json={"import_id": "imp-2", "backup": phone_backup()})
    assert r.status_code == 409
    assert [s["id"] for s in auth_client.get("/api/v1/workout-sessions").json()["items"]] == [SID]


def test_merge_takes_the_weights_of_a_v6_phone_backup(auth_client):
    _server_with_data(auth_client)
    backup = phone_backup() | {"format": "fitweek-backup-v6", "weight_logs": [
        {"date": "2026-12-02", "weight": 78.5, "waist": None, "note": "", "source": "manual"},
        {"date": "2026-11-30", "weight": 99, "waist": None, "note": "", "source": "manual"}]}
    r = auth_client.post("/api/v1/sync/import", json={"import_id": "m-6", "merge": True, "backup": backup})
    assert r.status_code == 200, r.text
    weights = {(w["date"], w["weight"]) for w in auth_client.get("/api/v1/weights").json()["items"]}
    assert weights == {("2026-11-30", 80), ("2026-12-02", 78.5)}


def test_a_program_or_a_measure_makes_the_server_not_empty(auth_client):
    state = auth_client.get("/api/state").json()
    data = {**state["data"], "weights": [{"id": "w1", "date": "2026-12-01", "weight": 80, "waist": None, "note": ""}]}
    auth_client.put("/api/state", json={"version": state["version"], "data": data})
    assert auth_client.get("/api/v1/sync/info").json()["empty"] is False


def test_restore_changes_the_shared_generation(auth_client):
    before = auth_client.get("/api/v1/sync/info").json()
    auth_client.post("/api/v1/restore", json=auth_client.get("/api/backup").json())
    after = auth_client.get("/api/v1/sync/info").json()
    assert after["generation"] == before["generation"] + 1 and after["server_id"] == before["server_id"]


def test_an_import_that_breaks_the_db_keys_changes_nothing_and_can_be_retried(auth_client):
    night = {"date": "2026-12-01", "bed_time": "23:00", "wake_time": "07:00", "source": "manual", "note": ""}
    bad = phone_backup(sleep_logs=[night, night])  # due notti nella stessa data
    r = auth_client.post("/api/v1/sync/import", json={"import_id": "imp-3", "backup": bad})
    assert r.status_code == 422
    assert auth_client.get("/api/v1/sync/info").json()["empty"] is True
    ok = auth_client.post("/api/v1/sync/import", json={"import_id": "imp-3", "backup": phone_backup(sleep_logs=[night])})
    assert ok.status_code == 200 and ok.json()["already"] is False


def _imported(auth_client):
    return auth_client.post("/api/v1/sync/import", json={"import_id": "imp-1", "backup": phone_backup()}).json()


def test_changes_made_on_the_phone_during_the_transfer_reach_the_server(auth_client):
    done = _imported(auth_client)
    later = {**PHONE_SESSION, "rev": 10, "notes": "scritta durante il trasferimento",
             "sets": [{**PHONE_SESSION["sets"][0], "reps": 9, "rev": 4}]}
    new = {**PHONE_SESSION, "id": "ph-2", "date": "2026-12-03", "rev": 1, "layout": None, "sets": []}
    state = phone_backup()["data"] | {"rotation": False}
    r = auth_client.post("/api/v1/sync/import/imp-1/catch-up", json={
        "sessions": [later, new], "base_revs": {"ph-1": 9}, "state": state, "state_base": done["version"]}).json()
    assert r == {"ok": True, "applied": ["ph-1", "ph-2"], "conflicts": [], "state": "applied"}
    s = auth_client.get("/api/v1/workout-sessions/ph-1").json()
    assert s["notes"] == "scritta durante il trasferimento" and s["sets"][0]["reps"] == 9 and len(s["sets"]) == 1
    assert auth_client.get("/api/state").json()["data"]["rotation"] is False


def test_a_session_changed_on_the_server_after_the_import_is_a_conflict_not_an_overwrite(auth_client):
    done = _imported(auth_client)
    auth_client.patch("/api/v1/workout-sessions/ph-1", json={"notes": "dal PC"})  # rev 9 → 10 sul server
    state = auth_client.get("/api/state").json()
    auth_client.put("/api/state", json={"version": state["version"], "data": state["data"] | {"rotation": False}})
    r = auth_client.post("/api/v1/sync/import/imp-1/catch-up", json={
        "sessions": [{**PHONE_SESSION, "rev": 10, "notes": "dal telefono, dopo"}], "base_revs": {"ph-1": 9},
        "state": phone_backup()["data"], "state_base": done["version"]}).json()
    assert r["conflicts"] == ["ph-1"] and r["applied"] == [] and r["state"] == "conflict"
    assert auth_client.get("/api/v1/workout-sessions/ph-1").json()["notes"] == "dal PC"
    copies = [x for x in auth_client.get("/api/v1/workout-sessions").json()["items"] if x["source"] == "conflict"]
    assert [x["notes"] for x in copies] == ["dal telefono, dopo"], "la versione del telefono resta accanto"
    assert auth_client.get("/api/state").json()["data"]["rotation"] is False


def test_catch_up_needs_a_known_import(auth_client):
    assert auth_client.post("/api/v1/sync/import/nessuna/catch-up", json={}).status_code == 404


def test_a_session_deleted_on_the_phone_during_the_transfer_is_deleted_on_the_server(auth_client):
    _imported(auth_client)
    r = auth_client.post("/api/v1/sync/import/imp-1/catch-up", json={"deleted": ["ph-1"], "base_revs": {"ph-1": 9}}).json()
    assert r["applied"] == ["ph-1"]
    assert auth_client.get("/api/v1/workout-sessions").json()["items"] == []


# ---- unione con un server che ha già dati (D-106) ----------------------------------------------------------

def _server_with_data(auth_client):
    new_session(auth_client)  # la seduta SID del server
    auth_client.put("/api/v1/weights/2026-11-30", json={"weight": 80})
    return auth_client.get("/api/state").json()["data"]


PHONE_PROGRAM = {"id": "p-phone", "name": "Dal telefono", "routines": {"A": [{"id": "a1", "name": "Panca", "reps": "8", "sets": [3], "video": ""}]}}


def test_merge_adds_what_the_server_lacks_and_keeps_the_server_state(auth_client):
    before = _server_with_data(auth_client)
    backup = phone_backup()
    backup["data"]["weights"] = [{"id": "w-ph", "date": "2026-12-01", "weight": 79, "waist": None, "note": ""},
                                 {"id": "w-srv", "date": "2026-11-30", "weight": 99, "waist": None, "note": ""}]
    r = auth_client.post("/api/v1/sync/import", json={"import_id": "m-1", "merge": True, "backup": backup, "extra_programs": [PHONE_PROGRAM]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["merged"] is True and body["conflicts"] == []
    ids = {s["id"] for s in auth_client.get("/api/v1/workout-sessions").json()["items"]}
    assert ids == {SID, "ph-1"}
    after = auth_client.get("/api/state").json()["data"]
    assert after["routines"] == before["routines"], "il programma in uso sul server resta"
    assert [p["id"] for p in after["programs"]] == ["p-phone"], "quello del telefono si aggiunge tra i salvati"
    weights = {(w["date"], w["weight"]) for w in auth_client.get("/api/v1/weights").json()["items"]}
    assert weights == {("2026-11-30", 80), ("2026-12-01", 79)}, "stesso giorno: vale la pesata del server"
    assert auth_client.get("/api/v1/exercise-notes").json()["items"][0]["note"] == "sedile 4"


def test_merge_keeps_both_versions_of_a_session_changed_on_both_sides(auth_client):
    auth_client.post("/api/v1/sync/import", json={"import_id": "imp-1", "backup": phone_backup()})
    auth_client.patch("/api/v1/workout-sessions/ph-1", json={"notes": "dal PC"})
    same_again = {**PHONE_SESSION}
    changed = {**PHONE_SESSION, "rev": 12, "notes": "dal telefono", "updated_at": "2026-12-02T10:00:00.000Z"}
    r = auth_client.post("/api/v1/sync/import", json={"import_id": "m-2", "merge": True, "backup": phone_backup(workout_sessions=[changed])}).json()
    assert len(r["conflicts"]) == 1 and r["conflicts"][0]["id"] == "ph-1"
    copy_id = r["conflicts"][0]["copy"]
    items = {s["id"]: s for s in auth_client.get("/api/v1/workout-sessions").json()["items"]}
    assert items["ph-1"]["notes"] == "dal PC" and items[copy_id]["notes"] == "dal telefono" and items[copy_id]["source"] == "conflict"
    assert len(items[copy_id]["sets"]) == 1
    again = auth_client.post("/api/v1/sync/import", json={"import_id": "m-3", "merge": True, "backup": phone_backup(workout_sessions=[same_again])}).json()
    assert again["conflicts"][0]["id"] == "ph-1", "la copia del telefono più vecchia di quella del server è ancora un conflitto"


def test_an_identical_session_is_not_copied(auth_client):
    auth_client.post("/api/v1/sync/import", json={"import_id": "imp-1", "backup": phone_backup()})
    r = auth_client.post("/api/v1/sync/import", json={"import_id": "m-4", "merge": True, "backup": phone_backup()}).json()
    assert r["conflicts"] == [] and r["sessions"] == 0
    assert len(auth_client.get("/api/v1/workout-sessions").json()["items"]) == 1


def test_without_merge_a_server_with_data_still_refuses(auth_client):
    _server_with_data(auth_client)
    assert auth_client.post("/api/v1/sync/import", json={"import_id": "m-5", "backup": phone_backup()}).status_code == 409
