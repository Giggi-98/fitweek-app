import json
import sqlite3

import pytest

from app.migrations import run_migrations

from .test_migrations import legacy_db

SID = "6b0c9e7a-0000-4000-8000-000000000001"


def new_session(c, sid=SID, routine="A", week=1, d="2026-11-09"):
    return c.post("/api/v1/workout-sessions", json={"id": sid, "routine": routine, "week": week, "date": d})


def test_v1_requires_auth(client):
    assert client.get("/api/v1/today").status_code == 401
    assert client.get("/api/v1/workout-sessions").status_code == 401


def test_today_shape(auth_client):
    t = auth_client.get("/api/v1/today").json()
    assert 1 <= t["program_week"] <= 8 and t["active_session"] is None
    assert t["routine"] in ("A", "B", "C", None)


def test_create_is_idempotent(auth_client):
    a = new_session(auth_client).json()
    b = new_session(auth_client).json()
    assert a["id"] == b["id"] == SID and a["status"] == "in_progress" and a["started_at"]
    assert len(auth_client.get("/api/v1/workout-sessions").json()["items"]) == 1
    assert auth_client.get("/api/v1/today").json()["active_session"]["id"] == SID


def test_set_upsert_and_delete(auth_client):
    new_session(auth_client)
    url = f"/api/v1/workout-sessions/{SID}/sets/a1/1"
    assert auth_client.put(url, json={"kg": 40, "reps": 10}).status_code == 200
    assert auth_client.put(url, json={"kg": 42.5, "reps": 9, "rir": 2}).status_code == 200  # ripetizione = update
    sets = auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["sets"]
    assert len(sets) == 1 and sets[0]["kg"] == 42.5 and sets[0]["reps"] == 9 and sets[0]["rir"] == 2
    assert auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/2", json={"completed": False}).status_code == 200
    assert auth_client.delete(url).status_code == 200
    sets = auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["sets"]
    assert [(s["set_index"], s["completed"]) for s in sets] == [(2, False)]


def test_set_validation(auth_client):
    new_session(auth_client)
    assert auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/1", json={"kg": -5}).status_code == 422
    assert auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/99", json={"kg": 5}).status_code == 422
    assert auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/1", json={"kg": "x"}).status_code == 422
    assert auth_client.put("/api/v1/workout-sessions/nope/sets/a1/1", json={"kg": 5}).status_code == 404


def test_finish_computes_duration(auth_client):
    new_session(auth_client)
    r = auth_client.patch(f"/api/v1/workout-sessions/{SID}", json={"status": "done", "cardio_min": 10, "notes": "ok"})
    s = r.json()
    assert s["status"] == "done" and s["ended_at"] and s["duration_min"] is not None and s["cardio_min"] == 10
    assert auth_client.get("/api/v1/today").json()["active_session"] is None


def test_soft_delete(auth_client, settings):
    new_session(auth_client)
    assert auth_client.delete(f"/api/v1/workout-sessions/{SID}").status_code == 200
    assert auth_client.get("/api/v1/workout-sessions").json()["items"] == []
    c = sqlite3.connect(settings.db_path)
    assert c.execute("SELECT deleted_at IS NOT NULL FROM workout_sessions").fetchone()[0] == 1


def test_filters(auth_client):
    new_session(auth_client, "s-a", "A", 1, "2026-11-09")
    new_session(auth_client, "s-b", "B", 1, "2026-11-11")
    auth_client.patch("/api/v1/workout-sessions/s-a", json={"status": "done"})
    items = auth_client.get("/api/v1/workout-sessions?routine=A&status=done&limit=1").json()["items"]
    assert [i["id"] for i in items] == ["s-a"]


def test_offline_session_keeps_the_time_it_happened(auth_client):
    """Una seduta rimasta in coda offline arriva giorni dopo: inizio e fine sono quelli dichiarati dal telefono
    (X-Edited-At), non l'orario di arrivo, altrimenti durata e battito dell'orologio sono di un altro momento."""
    start, end = "2026-11-25T19:55:00.000+01:00", "2026-11-25T21:25:00.000+01:00"
    auth_client.post("/api/v1/workout-sessions", json={"id": SID, "routine": "A", "week": 1, "date": "2026-11-25"},
                     headers={"X-Edited-At": start})
    s = auth_client.patch(f"/api/v1/workout-sessions/{SID}", json={"status": "done"}, headers={"X-Edited-At": end}).json()
    assert s["started_at"].startswith("2026-11-25T19:55") and s["ended_at"].startswith("2026-11-25T21:25")
    assert s["duration_min"] == 90


def test_list_pages_with_offset(auth_client):
    for i, day in enumerate(["2026-11-09", "2026-11-11", "2026-11-13"]):
        new_session(auth_client, f"s-{i}", "A", 1, day)
    page = lambda o: [i["id"] for i in auth_client.get(f"/api/v1/workout-sessions?limit=2&offset={o}").json()["items"]]
    assert page(0) == ["s-2", "s-1"] and page(2) == ["s-0"] and page(3) == []


def test_program_week_sets_start_date(auth_client):
    r = auth_client.put("/api/v1/program-week", json={"week": 3}).json()
    assert auth_client.get("/api/v1/today").json()["program_week"] == 3
    state = auth_client.get("/api/state").json()
    assert state["data"]["profile"]["startDate"] == r["startDate"] and state["data"]["profile"]["week"] == 3


def test_foreign_origin_rejected_on_v1(auth_client):
    r = auth_client.post("/api/v1/workout-sessions", json={"id": SID, "routine": "A", "week": 1, "date": "2026-11-09"},
                         headers={"Origin": "http://evil.example"})
    assert r.status_code == 403


def test_backup_v2_and_restore_roundtrip(auth_client):
    new_session(auth_client)
    auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/1", json={"kg": 40, "reps": 10})
    backup = auth_client.get("/api/backup").json()
    assert backup["format"] == "fitweek-backup-v6" and backup["workout_sessions"][0]["sets"][0]["kg"] == 40
    auth_client.delete(f"/api/v1/workout-sessions/{SID}")
    r = auth_client.post("/api/v1/restore", json=backup)
    assert r.status_code == 200 and r.json()["sessions"] == 1
    s = auth_client.get(f"/api/v1/workout-sessions/{SID}").json()
    assert s["sets"][0]["kg"] == 40


def test_restore_v1_backup_converts_workouts(auth_client, settings):
    state = auth_client.get("/api/state").json()
    state["data"]["workouts"] = [{"id": "old1", "routine": "B", "week": 2, "date": "2026-10-01", "duration": 80,
                                  "notes": "n", "sets": [{"exerciseId": "b1", "set": 1, "kg": 30, "reps": 8}]}]
    r = auth_client.post("/api/v1/restore", json={"format": "fitweek-backup-v1", "version": 1, "data": state["data"]})
    assert r.status_code == 200
    items = auth_client.get("/api/v1/workout-sessions").json()["items"]
    assert items[0]["id"] == "old1" and items[0]["sets"][0]["kg"] == 30
    assert list(settings.backup_dir.glob("pre-restore-*.sqlite"))


def test_restore_rejects_invalid(auth_client):
    assert auth_client.post("/api/v1/restore", json={"format": "x", "data": {}}).status_code == 422


def test_migration_copies_blob_workouts(tmp_path):
    db = tmp_path / "f.sqlite"

    def add(s):
        s["workouts"] = [{"id": "w1", "routine": "A", "week": 1, "date": "2026-11-09", "duration": 90, "notes": "x",
                          "sets": [{"exerciseId": "a1", "set": 1, "kg": 40, "reps": 10},
                                   {"exerciseId": "a1", "set": 2, "kg": 40, "reps": 9}]}]

    legacy_db(db, add)
    run_migrations(db, tmp_path / "b")
    run_migrations(db, tmp_path / "b")  # idempotente
    c = sqlite3.connect(db)
    assert c.execute("SELECT id, status, duration_min, source FROM workout_sessions").fetchall() == [("w1", "done", 90, "v1-blob")]
    assert c.execute("SELECT count(*) FROM set_logs").fetchone()[0] == 2
    blob = json.loads(c.execute("SELECT json FROM app_state").fetchone()[0])
    assert len(blob["workouts"]) == 1, "il blob resta intatto"


def test_set_kind_is_stored_validated_and_defaults_to_normal(auth_client):
    new_session(auth_client)
    base = f"/api/v1/workout-sessions/{SID}/sets/a1"
    assert auth_client.put(f"{base}/1", json={"kg": 20, "reps": 12, "kind": "warmup"}).status_code == 200
    assert auth_client.put(f"{base}/2", json={"kg": 40, "reps": 9}).status_code == 200
    assert auth_client.put(f"{base}/3", json={"kg": 40, "reps": 8, "kind": "inventato"}).status_code == 422
    kinds = [s["kind"] for s in auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["sets"]]
    assert kinds == ["warmup", "normal"]
    # una modifica successiva senza tipo riporta la serie a "normale": il tipo va rimandato come il RIR
    auth_client.put(f"{base}/1", json={"kg": 20, "reps": 12})
    assert auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["sets"][0]["kind"] == "normal"


def test_set_kind_survives_backup_and_restore(auth_client):
    new_session(auth_client)
    auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/1", json={"kg": 30, "reps": 10, "kind": "drop"})
    backup = auth_client.get("/api/backup").json()
    assert backup["workout_sessions"][0]["sets"][0]["kind"] == "drop"
    auth_client.put(f"/api/v1/workout-sessions/{SID}/sets/a1/1", json={"kg": 30, "reps": 10})
    assert auth_client.post("/api/v1/restore", json=backup).status_code == 200
    assert auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["sets"][0]["kind"] == "drop"
    del backup["workout_sessions"][0]["sets"][0]["kind"]  # backup fatto prima della 1.13
    assert auth_client.post("/api/v1/restore", json=backup).status_code == 200
    assert auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["sets"][0]["kind"] == "normal"


def test_original_program_is_the_verified_pdf_table_and_needs_a_session(client, auth_client):
    from app.seed import ROUTINES
    out = auth_client.get("/api/v1/program/original").json()
    assert out == {"routines": ROUTINES}
    assert [e["sets"] for e in out["routines"]["B"] if e["id"] == "b6"] == [[3, 3, 3, 3, 4, 4, 4, 4]]
    client.cookies.clear()
    assert client.get("/api/v1/program/original").status_code == 401


@pytest.mark.usefixtures("legacy_db")  # modifica la scheda del PDF di un'installazione esistente
def test_program_edits_and_exercise_archive_are_accepted_in_the_state(auth_client):
    state = auth_client.get("/api/state").json()
    data = state["data"]
    removed = data["routines"]["A"].pop(1)
    data["routines"]["A"][0].update({"rest": 120, "muscle": "Dorsali", "sets": [4] * 8})
    data["routines"]["A"].append({"id": "x-new1", "name": "Rematore manubrio", "reps": "8–10", "sets": [3] * 8, "video": "", "rest": 90, "muscle": "Dorsali"})
    data["exerciseArchive"] = [removed]
    assert auth_client.put("/api/state", json=state).status_code == 200
    saved = auth_client.get("/api/state").json()["data"]
    assert saved["routines"]["A"][0]["rest"] == 120 and saved["exerciseArchive"][0]["id"] == removed["id"]
    for bad in ({"rest": 5}, {"name": ""}, {"video": "http://insicuro.example"}):
        broken = auth_client.get("/api/state").json()
        broken["data"]["routines"]["A"][0].update(bad)
        assert auth_client.put("/api/state", json=broken).status_code == 422, bad


@pytest.mark.usefixtures("legacy_db")  # rotazione sulla scheda A/B/C
def test_rotation_proposes_the_routine_after_the_last_one_done(auth_client):
    """D-054: in rotazione la giornata di oggi non dipende dal giorno della settimana."""
    from datetime import date, timedelta
    s = auth_client.get("/api/state").json()
    s["data"]["rotation"] = True
    assert auth_client.put("/api/state", json=s).status_code == 200
    assert auth_client.get("/api/v1/today").json()["routine"] == "A"  # nessuna seduta: la prima
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    new_session(auth_client, "s-c", "C", d=yesterday)
    auth_client.patch("/api/v1/workout-sessions/s-c", json={"status": "done"})
    assert auth_client.get("/api/v1/today").json()["routine"] == "A"  # dopo C si ricomincia
    new_session(auth_client, "s-a", "A", d=date.today().isoformat())
    auth_client.patch("/api/v1/workout-sessions/s-a", json={"status": "done"})
    assert auth_client.get("/api/v1/today").json()["routine"] == "A"  # fatta oggi: oggi resta la sua giornata


def test_chosen_program_length_and_its_end_are_reported(auth_client):
    """D-055: la durata la sceglie l'utente; finito il programma, /today lo dice invece di tacere."""
    from datetime import date, timedelta
    s = auth_client.get("/api/state").json()
    s["data"]["programWeeks"] = 4
    s["data"]["profile"]["startDate"] = (date.today() - timedelta(weeks=3)).isoformat()
    assert auth_client.put("/api/state", json=s).status_code == 200
    t = auth_client.get("/api/v1/today").json()
    assert (t["program_weeks"], t["program_week"], t["program_over"]) == (4, 4, False)
    s = auth_client.get("/api/state").json()
    s["data"]["profile"]["startDate"] = (date.today() - timedelta(weeks=4)).isoformat()
    assert auth_client.put("/api/state", json=s).status_code == 200
    t = auth_client.get("/api/v1/today").json()
    assert (t["program_week"], t["program_over"]) == (4, True)
    for bad in (0, 53):
        s["data"]["programWeeks"] = bad
        assert auth_client.put("/api/state", json=s).status_code == 422


def test_paused_program_keeps_its_week_and_proposes_no_day(auth_client):
    """D-056: in pausa le settimane non avanzano, oggi non propone giornate; la settimana si imposta dal giorno della pausa."""
    from datetime import date, timedelta
    s = auth_client.get("/api/state").json()
    s["data"]["profile"].update(startDate=(date.today() - timedelta(weeks=5)).isoformat(),
                                pausedSince=(date.today() - timedelta(weeks=3)).isoformat())
    assert auth_client.put("/api/state", json=s).status_code == 200
    t = auth_client.get("/api/v1/today").json()
    assert (t["paused"], t["program_week"], t["routine"]) == (True, 3, None)
    assert auth_client.put("/api/v1/program-week", json={"week": 1}).status_code == 200
    assert auth_client.get("/api/v1/today").json()["program_week"] == 1
    s = auth_client.get("/api/state").json()
    s["data"]["profile"]["pausedSince"] = "2026-02-30"
    assert auth_client.put("/api/state", json=s).status_code == 422


def test_choice_to_continue_after_the_end_is_saved(auth_client):
    """D-057: "continua con l'ultima settimana" è una scelta salvata dell'utente, non un default silenzioso."""
    s = auth_client.get("/api/state").json()
    s["data"]["profile"]["keepLastWeek"] = True
    assert auth_client.put("/api/state", json=s).status_code == 200
    assert auth_client.get("/api/state").json()["data"]["profile"]["keepLastWeek"] is True
    s = auth_client.get("/api/state").json()
    s["data"]["profile"]["keepLastWeek"] = "forse"
    assert auth_client.put("/api/state", json=s).status_code == 422


def test_new_install_starts_from_one_empty_day_and_can_add_days(auth_client):
    """D-058: un'installazione nuova non ha la scheda dell'autore; oggi propone la sua prima giornata e se ne aggiungono altre."""
    assert auth_client.get("/api/v1/today").json()["routine"] == "A"
    s = auth_client.get("/api/state").json()
    s["data"]["routines"]["B"] = [{"id": "x-squat", "name": "Squat", "reps": "5", "sets": [5] * 8, "video": "", "rest": 180, "muscle": "Gambe"}]
    assert auth_client.put("/api/state", json=s).status_code == 200
    assert list(auth_client.get("/api/state").json()["data"]["routines"]) == ["A", "B"]


def test_day_names_are_saved_and_must_name_existing_days(auth_client):
    """D-059: le giornate hanno un nome scelto dall'utente; un nome per una giornata che non c'è viene rifiutato."""
    s = auth_client.get("/api/state").json()
    s["data"]["dayNames"] = {"A": "Spinta"}
    assert auth_client.put("/api/state", json=s).status_code == 200
    s = auth_client.get("/api/state").json()
    assert s["data"]["dayNames"] == {"A": "Spinta"}
    s["data"]["dayNames"] = {"Z": "Gambe"}
    assert auth_client.put("/api/state", json=s).status_code == 422
    s["data"]["dayNames"] = {"A": "x" * 41}
    assert auth_client.put("/api/state", json=s).status_code == 422


def test_saved_programs_are_kept_in_the_state_and_validated(auth_client):
    """D-060: i programmi messi da parte restano nello stato; una giornata inesistente nel loro calendario è rifiutata."""
    s = auth_client.get("/api/state").json()
    saved = {"id": "p-1", "name": "Forza", "routines": {"A": [], "B": []}, "schedule": {"0": "A", "3": "B"},
             "dayNames": {"B": "Gambe"}, "rotation": False, "programWeeks": 6, "authorProgram": False, "savedAt": "2026-12-09"}
    s["data"].update(programs=[saved], programId="p-2", programName="Ipertrofia")
    assert auth_client.put("/api/state", json=s).status_code == 200
    s = auth_client.get("/api/state").json()
    assert (s["data"]["programs"], s["data"]["programName"]) == ([{**saved, "programFile": None, "deloadWeeks": None}], "Ipertrofia")
    s["data"]["programs"][0]["schedule"] = {"0": "C"}
    assert auth_client.put("/api/state", json=s).status_code == 422


PLAN = {"program": "Forza", "day": "Spinta", "exercises": [
    {"id": "a1", "name": "Panca piana", "reps": "6–8", "sets": 4, "rest": 120, "muscle": "Petto"}]}


def test_session_keeps_the_program_snapshot_through_backup_and_restore(auth_client):
    """D-061: la seduta porta la fotografia del programma all'avvio; senza (app vecchie) resta null."""
    body = {"id": SID, "routine": "A", "week": 1, "date": "2026-12-09", "plan": PLAN}
    assert auth_client.post("/api/v1/workout-sessions", json=body).json()["plan"] == PLAN
    backup = auth_client.get("/api/backup").json()
    assert backup["workout_sessions"][0]["plan"] == PLAN
    assert auth_client.post("/api/v1/restore", json=backup).status_code == 200
    assert auth_client.get(f"/api/v1/workout-sessions/{SID}").json()["plan"] == PLAN
    old = {"id": "old-app", "routine": "A", "week": 1, "date": "2026-12-09"}
    assert auth_client.post("/api/v1/workout-sessions", json=old).json()["plan"] is None
    bad = {**body, "id": "bad", "plan": {**PLAN, "exercises": [{**PLAN["exercises"][0], "sets": 99}]}}
    assert auth_client.post("/api/v1/workout-sessions", json=bad).status_code == 422


def test_exercise_links_are_kept_and_never_point_to_themselves(auth_client):
    """D-062: lo storico collegato sta nello stato; un esercizio collegato a sé stesso è rifiutato."""
    s = auth_client.get("/api/state").json()
    s["data"]["exerciseLinks"] = {"x-old": "a1"}
    assert auth_client.put("/api/state", json=s).status_code == 200
    s = auth_client.get("/api/state").json()
    assert s["data"]["exerciseLinks"] == {"x-old": "a1"}
    s["data"]["exerciseLinks"] = {"a1": "a1"}
    assert auth_client.put("/api/state", json=s).status_code == 422


def test_exercise_can_repeat_in_a_day_but_not_be_of_itself(auth_client):
    """D-063: un'altra occorrenza dello stesso movimento ha un id suo e `of`; `of` uguale all'id è rifiutato."""
    s = auth_client.get("/api/state").json()
    first = {"id": "x-bench", "name": "Panca piana", "reps": "6", "sets": [4], "video": ""}
    s["data"]["routines"]["A"] = [first, {**first, "id": "x-again", "of": "x-bench", "name": "Panca piana · 2ª"}]
    assert auth_client.put("/api/state", json=s).status_code == 200
    s = auth_client.get("/api/state").json()
    assert s["data"]["routines"]["A"][-1]["of"] == first["id"]
    s["data"]["routines"]["A"][-1]["of"] = "x-again"
    assert auth_client.put("/api/state", json=s).status_code == 422


def test_program_revisions_are_kept_and_validated(auth_client):
    """D-064: le versioni del programma stanno nello stato; una giornata con nome ma inesistente e più di 30 versioni sono rifiutate."""
    s = auth_client.get("/api/state").json()
    rev = {"id": "r-1", "programId": "p-1", "savedAt": "2026-12-09", "routines": {"A": [{"id": "x-1", "name": "Panca", "reps": "8", "sets": [3], "video": ""}]}, "dayNames": {"A": "Spinta"}}
    s["data"]["programRevisions"] = [rev]
    assert auth_client.put("/api/state", json=s).status_code == 200
    s = auth_client.get("/api/state").json()
    assert s["data"]["programRevisions"][0]["dayNames"] == {"A": "Spinta"}
    s["data"]["programRevisions"] = [{**rev, "dayNames": {"B": "Gambe"}}]
    assert auth_client.put("/api/state", json=s).status_code == 422
    s["data"]["programRevisions"] = [{**rev, "id": f"r-{i}"} for i in range(31)]
    assert auth_client.put("/api/state", json=s).status_code == 422


def test_a_missed_day_is_created_already_skipped_and_never_counts(auth_client):
    """D-065: una giornata non fatta si registra "saltata" in una sola scrittura: nessun inizio, mai seduta in corso."""
    body = {"id": "skip-1", "routine": "A", "week": 1, "date": "2026-12-07", "status": "skipped"}
    s = auth_client.post("/api/v1/workout-sessions", json=body).json()
    assert (s["status"], s["started_at"]) == ("skipped", None)
    today = auth_client.get("/api/v1/today").json()
    assert today["active_session"] is None
    assert auth_client.post("/api/v1/workout-sessions", json={**body, "id": "bad", "status": "done"}).status_code == 422


def test_imported_program_keeps_its_file_info_and_the_author_fixture_matches_the_seed(auth_client):
    """D-068: un programma importato porta impronta e punti da verificare, da salvato e da attivo; la fixture dei
    test JS del formato è la scheda del PDF di app/seed.py (il round trip prova quella vera)."""
    import json
    from pathlib import Path
    from app.seed import legacy_initial_state

    fixture = json.loads((Path(__file__).parent / "js/fixtures/author-program.json").read_text())
    assert fixture["routines"] == legacy_initial_state()["routines"]
    info = {"fingerprint": "0123456789abcdef", "importedAt": "2026-12-10", "checks": ["Seduta A → Panca: settimana 3 da verificare"]}
    s = auth_client.get("/api/state").json()
    saved = {"id": "p-imp", "name": "Importato", "routines": {"A": [{"id": "i1", "name": "Panca", "reps": "8", "sets": [3]}]}, "programFile": info}
    s["data"].update(programs=[saved], programFile=info)
    assert auth_client.put("/api/state", json=s).status_code == 200
    s = auth_client.get("/api/state").json()
    assert s["data"]["programs"][0]["programFile"] == info and s["data"]["programFile"] == info
    s["data"]["programFile"] = {**info, "fingerprint": "nonesadecimale!!"}
    assert auth_client.put("/api/state", json=s).status_code == 422


def test_rotation_ignores_deleted_sessions_and_sessions_outside_the_program(auth_client):
    """Rotazione (D-054): una seduta eliminata non conta più; una seduta libera (giornata fuori dal programma,
    D-071) non sposta la rotazione e non diventa la giornata di oggi."""
    from datetime import date, timedelta
    s = auth_client.get("/api/state").json()
    s["data"].update(rotation=True, routines={"A": [], "B": [], "C": []})
    assert auth_client.put("/api/state", json=s).status_code == 200
    day = lambda n: (date.today() - timedelta(days=n)).isoformat()  # noqa: E731
    for sid, routine, d in [("s-a", "A", day(3)), ("s-b", "B", day(2)), ("s-free", "libero", day(1))]:
        new_session(auth_client, sid, routine, d=d)
        auth_client.patch(f"/api/v1/workout-sessions/{sid}", json={"status": "done"})
    assert auth_client.get("/api/v1/today").json()["routine"] == "C", "la seduta libera di ieri non conta"
    assert auth_client.delete("/api/v1/workout-sessions/s-b").status_code == 200
    assert auth_client.get("/api/v1/today").json()["routine"] == "B", "B eliminata: la prossima è quella dopo A"
    new_session(auth_client, "s-free2", "libero", d=date.today().isoformat())
    auth_client.patch("/api/v1/workout-sessions/s-free2", json={"status": "done"})
    assert auth_client.get("/api/v1/today").json()["routine"] == "B", "libera oggi: oggi resta la giornata del programma"


def test_exercise_weight_step_is_optional_and_bounded(auth_client):
    """D-072: passo del peso per esercizio; assente = preferenza generale; fuori dai limiti rifiutato."""
    s = auth_client.get("/api/state").json()
    s["data"]["routines"]["A"] = [{"id": "x-db", "name": "Curl manubri", "reps": "10", "sets": [3], "step": 2}]
    assert auth_client.put("/api/state", json=s).status_code == 200
    s = auth_client.get("/api/state").json()
    assert s["data"]["routines"]["A"][0]["step"] == 2
    s["data"]["routines"]["A"][0]["step"] = 0.1
    assert auth_client.put("/api/state", json=s).status_code == 422
