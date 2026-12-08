"""Pasti composti (legacy, D-049/D-051): l'API non li scrive più, ma quelli già registrati si leggono ancora (app 1.22
all'avvio) e tornano intatti da un backup, voci comprese."""
import pytest

from .conftest import put_legacy

pytestmark = pytest.mark.usefixtures("legacy_db")
MON = "2026-11-09"

TRAY = [
    {"name": "Pasta (porzione mensa, senza salsa)", "category": "primo", "qty": 1, "kcal": 330, "protein_g": 11, "nutrition_source": "estimate", "food_id": "f-pasta", "takeaway": False},
    {"name": "Petto di pollo ai ferri", "category": "secondo", "qty": 1, "kcal": 200, "protein_g": 35, "nutrition_source": "estimate", "food_id": None, "takeaway": True},
]


def test_takeaway_lists_the_items_brought_home(auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="m1", date=MON, slot="lunch", items=TRAY, kcal=330, protein_g=11)
    assert [i["name"] for i in auth_client.get(f"/api/v1/takeaway?date={MON}").json()["items"]] == ["Petto di pollo ai ferri"]


def test_pane_template_for_dinner(auth_client):
    t = {x["id"]: x for x in auth_client.get("/api/v1/meal-templates").json()["items"]}
    assert t["t-secondo-pane2"]["kcal"] == 840 and t["t-secondo-pane2"]["slot"] == "dinner"


def test_backup_roundtrip_keeps_items_and_foods(auth_client, settings):
    put_legacy(settings.db_path, "meal_logs", id="m7", date=MON, slot="lunch", items=TRAY, kcal=330, protein_g=11, nutrition_source="estimate")
    put_legacy(settings.db_path, "foods", id="f-custom", category="secondo", name="Spezzatino", kcal=380)
    b = auth_client.get("/api/backup").json()
    assert b["meal_logs"][0]["items"][1]["takeaway"] is True and any(f["name"] == "Spezzatino" for f in b["foods"])
    b_without = {**b, "meal_logs": [], "foods": []}
    assert auth_client.post("/api/v1/restore", json=b_without).status_code == 200
    assert auth_client.get(f"/api/v1/meal-logs?from={MON}&to={MON}").json()["items"] == []
    assert auth_client.post("/api/v1/restore", json=b).status_code == 200
    log = auth_client.get(f"/api/v1/meal-logs?from={MON}&to={MON}").json()["items"][0]
    assert len(log["items"]) == 2 and log["kcal"] == 330
    assert any(f["name"] == "Spezzatino" for f in auth_client.get("/api/v1/foods").json()["items"])
