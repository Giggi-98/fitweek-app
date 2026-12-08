"""Sonno, note per esercizio e spesa reale nel backup (1.8)."""
from app import domain


def test_sleep_duration_and_average_across_midnight():
    assert domain.sleep_minutes("23:30", "07:00") == 450
    assert domain.sleep_minutes("02:00", "09:15") == 435
    assert domain.average_clock(["23:30", "00:30"]) == "00:00"
    assert domain.average_clock(["02:00", "00:00", "01:00"]) == "01:00"
    assert domain.average_clock([]) is None


def test_sleep_crud_and_summary(auth_client):
    assert auth_client.put("/api/v1/sleep/2026-11-10", json={"bed_time": "00:15", "wake_time": "07:45"}).json()["duration_min"] == 450
    auth_client.put("/api/v1/sleep/2026-11-11", json={"bed_time": "23:45", "wake_time": "07:15"})
    auth_client.put("/api/v1/sleep/2026-11-11", json={"bed_time": "23:45", "wake_time": "06:45", "note": "sveglia presto"})  # modifica
    out = auth_client.get("/api/v1/sleep?from=2026-11-09&to=2026-11-15").json()
    assert [n["date"] for n in out["items"]] == ["2026-11-10", "2026-11-11"]
    assert out["items"][1]["duration_min"] == 420 and out["items"][1]["note"] == "sveglia presto"
    assert out["summary"] == {"nights": 2, "duration_avg_min": 435, "bedtime_avg": "00:00"}
    weekly = auth_client.get("/api/v1/weekly-summary?week_start=2026-11-09").json()
    assert weekly["totals"]["sleep"]["nights"] == 2
    assert weekly["days"][1]["sleep"]["bed_time"] == "00:15" and weekly["days"][0]["sleep"] is None
    auth_client.delete("/api/v1/sleep/2026-11-10")
    assert len(auth_client.get("/api/v1/sleep?from=2026-11-09&to=2026-11-15").json()["items"]) == 1


def test_sleep_rejects_bad_input(auth_client):
    assert auth_client.put("/api/v1/sleep/2026-11-10", json={"bed_time": "25:00", "wake_time": "07:00"}).status_code == 422
    assert auth_client.put("/api/v1/sleep/2026-13-40", json={"bed_time": "23:00", "wake_time": "07:00"}).status_code == 422
    assert auth_client.get("/api/v1/sleep").status_code == 200


def test_exercise_notes(auth_client):
    assert auth_client.put("/api/v1/exercise-notes/a1", json={"note": " Sedile 4, presa larga "}).status_code == 200
    auth_client.put("/api/v1/exercise-notes/a2", json={"note": ""})
    assert auth_client.get("/api/v1/exercise-notes").json()["items"][0]["note"] == "Sedile 4, presa larga"
    assert len(auth_client.get("/api/v1/exercise-notes").json()["items"]) == 1
    assert auth_client.put("/api/v1/exercise-notes/a1%20x", json={"note": "x"}).status_code == 422


def test_backup_v4_roundtrip_keeps_new_tables(auth_client):
    auth_client.put("/api/v1/sleep/2026-11-10", json={"bed_time": "00:15", "wake_time": "07:45"})
    auth_client.put("/api/v1/exercise-notes/a1", json={"note": "Sedile 4"})
    backup = auth_client.get("/api/backup").json()
    backup["grocery_spend"] = [{"week_start": "2026-11-09", "amount": 41, "note": ""}]  # legacy: solo dal backup
    assert backup["format"] == "fitweek-backup-v5" and len(backup["sleep_logs"]) == 1
    auth_client.delete("/api/v1/sleep/2026-11-10")
    auth_client.put("/api/v1/exercise-notes/a1", json={"note": "cambiata"})
    assert auth_client.post("/api/v1/restore", json=backup).status_code == 200
    assert auth_client.get("/api/v1/sleep?from=2026-11-10&to=2026-11-10").json()["items"][0]["bed_time"] == "00:15"
    assert auth_client.get("/api/v1/exercise-notes").json()["items"][0]["note"] == "Sedile 4"
    assert auth_client.get("/api/v1/grocery-spend").json()["items"][0]["amount"] == 41
    # Un backup v3 (senza le tabelle nuove) non le tocca.
    old = {k: v for k, v in backup.items() if k not in ("sleep_logs", "exercise_notes", "grocery_spend")} | {"format": "fitweek-backup-v3"}
    assert auth_client.post("/api/v1/restore", json=old).status_code == 200
    assert len(auth_client.get("/api/v1/sleep?from=2026-11-10&to=2026-11-10").json()["items"]) == 1
