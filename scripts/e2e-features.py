"""Solo per scripts/e2e.sh: attiva peso, sonno e orologio sul server di prova appena creato (D-052)."""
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
state["data"]["features"] = {"weight": True, "sleep": True, "watch": True}
call("PUT", "/api/state", state)
call("POST", "/api/logout", {})
