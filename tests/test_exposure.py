"""Server raggiungibile da Internet dietro un proxy HTTPS (P3.19): limite comune ai tentativi da indirizzi pubblici,
rete di casa esclusa, cookie solo HTTPS quando la richiesta arriva in HTTPS."""
from fastapi.testclient import TestClient

from app.main import create_app
from app.security import is_remote
from .conftest import PASSWORD, make_settings


def test_is_remote():
    assert is_remote("8.8.8.8")
    assert not any(is_remote(ip) for ip in ("192.168.1.20", "10.0.0.3", "172.22.0.1", "127.0.0.1", "::1", "fe80::1"))
    assert is_remote("testclient")  # illeggibile: vale pubblico


def test_many_public_addresses_share_one_limit_home_network_is_not_blocked(tmp_path):
    app = create_app(make_settings(tmp_path, login_max_failures=100, remote_login_max_failures=3))
    for i in range(3):
        c = TestClient(app, client=(f"8.8.4.{i}", 5000))
        assert c.post("/api/login", json={"password": "nope"}).status_code == 401
    other = TestClient(app, client=("8.8.4.99", 5000))
    r = other.post("/api/login", json={"password": PASSWORD})
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 0
    home = TestClient(app, client=("192.168.1.20", 5000))
    assert home.post("/api/login", json={"password": PASSWORD}).status_code == 200


def test_cookie_is_secure_only_over_https(tmp_path):
    app = create_app(make_settings(tmp_path))
    plain = TestClient(app).post("/api/login", json={"password": PASSWORD})
    assert "secure" not in plain.headers["set-cookie"].lower()
    https = TestClient(app, base_url="https://testserver").post("/api/login", json={"password": PASSWORD})
    assert "secure" in https.headers["set-cookie"].lower()
