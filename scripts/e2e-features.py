"""Solo per scripts/e2e.sh: il server di prova appena creato è un'installazione nuova; i test partono come
un'installazione esistente, con peso, sonno e orologio attivi (D-052) e la scheda A/B/C del PDF sui giorni
lun/mer/ven (D-058). ux.e2e.js prova anche l'installazione nuova."""
import http.cookiejar
import json
import sys
import urllib.request

url, password = sys.argv[1], sys.argv[2]
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def call(method, path, body=None):
    req = urllib.request.Request(url + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json", "Origin": url})
    with opener.open(req) as r:
        return json.load(r)


call("POST", "/api/login", {"password": password})
state = call("GET", "/api/state")
data = state["data"]
data["features"] = {"weight": True, "sleep": True, "watch": True}
data["routines"] = call("GET", "/api/v1/program/original")["routines"]
for key in ("authorProgram", "rotation", "schedule"):
    data.pop(key, None)
call("PUT", "/api/state", state)
call("POST", "/api/logout", {})
