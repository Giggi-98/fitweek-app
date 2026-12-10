"""Le scritture della seduta hanno la stessa risposta dal server e dal telefono (D-103): i casi stanno in
tests/fixtures/write-validation.json, controllati anche da tests/js/validate.test.mjs."""
import json
from pathlib import Path

import pytest

CASES = json.loads((Path(__file__).parent / "fixtures" / "write-validation.json").read_text())["cases"]


@pytest.mark.parametrize("case", CASES, ids=[f"{c['method']} {c['path'].split('fx-1')[-1]} {json.dumps(c['body'])[:60]}" for c in CASES])
def test_server_accepts_and_rejects_like_the_phone(auth_client, case):
    auth_client.post("/api/v1/workout-sessions", json={"id": "fx-1", "routine": "A", "week": 1, "date": "2026-12-10"})
    r = auth_client.request(case["method"], case["path"], json=case["body"])
    assert (r.status_code == 200) == case["ok"], r.text
    if not case["ok"]:
        assert r.status_code == 422, r.text
