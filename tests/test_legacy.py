"""Funzioni alimentari dismesse (D-051): le scritture dei client vecchi ricevono 410 e non cambiano nulla, le letture
usate dall'app 1.22 all'avvio restano, i dati restano nel backup."""
import pytest

from app.legacy import RETIRED_DETAIL

pytestmark = pytest.mark.usefixtures("legacy_db")

WRITES = [
    ("PUT", "/api/v1/meal-logs/m1", {"date": "2026-11-09", "slot": "lunch", "description": "Riso"}),
    ("DELETE", "/api/v1/meal-logs/m1", None),
    ("PUT", "/api/v1/meal-templates/t-pasta-tonno", {"slot": "lunch", "name": "Altro", "kcal": 1}),
    ("DELETE", "/api/v1/meal-templates/t-pasta-tonno", None),
    ("PUT", "/api/v1/foods/f-pasta", {"category": "primo", "name": "Pasta", "kcal": 1}),
    ("DELETE", "/api/v1/foods/f-pasta", None),
    ("PUT", "/api/v1/grocery-spend/2026-11-09", {"amount": 40}),
    ("DELETE", "/api/v1/grocery-spend/2026-11-09", None),
    ("GET", "/api/v1/food-search?q=yogurt", None),
    ("GET", "/api/v1/food-barcode/8001234567890", None),
]


def legacy_rows(c):
    backup = c.get("/api/backup").json()
    return {k: backup[k] for k in ("meal_logs", "meal_templates", "foods", "grocery_spend")} | {
        k: backup["data"][k] for k in ("meals", "groceries", "inventory")}


def test_food_writes_and_product_search_are_gone_with_a_clear_410(auth_client):
    before = legacy_rows(auth_client)
    for method, path, body in WRITES:
        r = auth_client.request(method, path, json=body)
        assert (r.status_code, r.json()["detail"]) == (410, RETIRED_DETAIL), path
    assert legacy_rows(auth_client) == before


def test_reads_used_by_the_old_app_at_startup_still_answer(auth_client):
    assert auth_client.get("/api/v1/meal-templates").json()["items"]
    assert auth_client.get("/api/v1/foods").json()["items"]
    assert auth_client.get("/api/v1/meal-logs?from=2026-11-09&to=2026-11-15").json() == {"items": []}
    assert auth_client.get("/api/v1/grocery-spend").json() == {"items": []}
    assert auth_client.get("/api/v1/takeaway?date=2026-11-09").json()["items"] == []


@pytest.mark.parametrize("change", [
    lambda d: d["meals"]["Lunedì"].update(lunch="Altro"),
    lambda d: d["groceries"][0].update(checked=True),
    lambda d: d["inventory"].append({"id": "i1", "name": "Riso", "qty": "1 kg"}),
    lambda d: d["profile"].update(budget=80),
    lambda d: d["profile"].update(proteinTarget=130),
])
def test_state_write_that_changes_food_parts_is_refused_and_changes_nothing(auth_client, change):
    s = auth_client.get("/api/state").json()
    change(s["data"])
    s["data"]["weights"].append({"id": "w1", "date": "2026-11-09", "weight": 89.4, "waist": None, "note": ""})
    r = auth_client.put("/api/state", json=s)
    assert (r.status_code, r.json()["detail"]) == (410, RETIRED_DETAIL)
    after = auth_client.get("/api/state").json()
    assert after["version"] == s["version"] and after["data"]["weights"] == []


def test_state_write_with_food_parts_unchanged_passes(auth_client):
    """Un client vecchio che salva una pesata (e rimanda pasti e spesa come li ha ricevuti) non viene bloccato."""
    s = auth_client.get("/api/state").json()
    s["data"]["weights"].append({"id": "w1", "date": "2026-11-09", "weight": 89.4, "waist": None, "note": ""})
    assert auth_client.put("/api/state", json=s).status_code == 200


def test_targets_already_saved_are_still_reported_and_restored(auth_client):
    backup = auth_client.get("/api/backup").json()
    backup["data"]["profile"].update(proteinTarget=130, kcalTarget=2100)
    assert auth_client.post("/api/v1/restore", json=backup).status_code == 200  # il ripristino recupera i dati legacy
    assert auth_client.get("/api/v1/weekly-summary").json()["targets"] == {"protein_g": 130, "kcal": 2100}
