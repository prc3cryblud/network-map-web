"""Check the running isolated Compose project. Python 3 standard library only."""
import http.cookiejar
import json
import urllib.request

base = "http://127.0.0.1:5186/api/"
session = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

def call(path, method="GET", token=""):
    req = urllib.request.Request(base + path, method=method, headers={"X-CSRF":token})
    with session.open(req, timeout=15) as result:
        if result.status == 204:
            return None
        return json.load(result)

assert call("session")["classroom"]
call("guest", "POST", call("session")["token"])
assert call("session")["login"] == "Гость"
maps = call("maps")
assert sorted(m["count"] for m in maps) == [9, 100]
campus = call("maps/" + next(m["id"] for m in maps if m["count"] == 100))
assert len(campus["nodes"]) == 100 and len(campus["links"]) == 150
print("Guest sign-in, PostgreSQL and demo maps passed.")
