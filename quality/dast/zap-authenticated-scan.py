#!/usr/bin/env python3
"""Authenticated passive ZAP scan against the real Medusa server.

Talks to the ZAP daemon API directly (http://127.0.0.1:8090/JSON/...) with
the X-ZAP-API-Key header and stdlib urllib only. (The zapv2 client sends
API calls through the proxy with Host "zap", which the daemon's API
address restrictions reject; direct calls keep Host 127.0.0.1.)

Flow: create context -> httpAuthentication (real /personal/session login
performed by ZAP itself) -> user + credentials -> forced user -> probe
through the proxy must return 200 -> spider protected endpoints as the
user -> wait passive scan -> export alerts. Exit 2 on High/Medium alerts,
1 on setup/auth failure. Credentials and tokens are never printed.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ["REALAPP_BASE_URL"]
PASSWORD = os.environ.get("REALAPP_SEED_PASSWORD", "RealAppCIUser2026!")
EMAIL = "realapp-owner@example.invalid"
API = "http://127.0.0.1:8090/JSON"
KEY = os.environ.get("ZAP_API_KEY", "realapp-ci-local")


def api(path: str, params: dict | None = None):
    url = f"{API}/{path}/" + (f"?{urllib.parse.urlencode(params)}" if params else "")
    req = urllib.request.Request(url, headers={"X-ZAP-API-Key": KEY})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            body = json.loads(e.read().decode())
            detail = str(body.get("code", "")) + ": " + str(body.get("message", ""))[:200]
        except Exception:
            detail = "(unparsable error body)"
        raise RuntimeError(f"ZAP API {path} HTTP {e.code} {detail}") from e


def api_result(path: str, params: dict | None = None):
    out = api(path, params)
    return out.get("Result", out)


for _ in range(90):
    try:
        version = api_result("core/view/version")
        print(f"ZAP daemon ready: {version}")
        break
    except Exception:
        time.sleep(2)
else:
    print("FAIL: ZAP daemon not reachable after 180s")
    sys.exit(1)

ctx_name = f"realapp-auth-{os.environ.get('GITHUB_RUN_ID', 'x')}"
context_id = api_result("context/action/newContext", {"contextName": ctx_name})
print(f"context id: {context_id}")

method_params = json.dumps(
    {
        "loginURL": f"{BASE}/personal/session",
        "loginPostData": json.dumps({"email": EMAIL, "password": PASSWORD}),
        "authHeaderName": "Authorization",
    }
)
api_result(
    "authentication/action/setAuthenticationMethod",
    {"contextId": context_id, "authMethodName": "httpAuthentication", "authMethodConfigParams": method_params},
)
user_id = api_result("users/action/newUser", {"contextId": context_id, "name": "realapp-owner"})
api_result(
    "users/action/setAuthenticationCredentials",
    {
        "contextId": context_id,
        "userId": user_id,
        "authcredentialsconfigparams": json.dumps({"user": EMAIL, "pass": PASSWORD}),
    },
)
api_result("users/action/setUserEnabled", {"contextId": context_id, "userId": user_id, "enabled": "true"})
api_result("forcedUser/action/setForcedUser", {"contextId": context_id, "userId": user_id})
api_result("forcedUser/action/setForcedUserModeEnabled", {"boolean": "true"})
api_result("context/action/setContextInScope", {"contextName": ctx_name, "booleanInScope": "true"})
escaped = BASE.replace(".", r"\.")
api_result("context/action/includeInContext", {"contextName": ctx_name, "regex": escaped + ".*"})
api_result("context/action/excludeFromContext", {"contextName": ctx_name, "regex": escaped + "/health"})

proxy = urllib.request.ProxyHandler({"http": "http://127.0.0.1:8090", "https": "http://127.0.0.1:8090"})
opener = urllib.request.build_opener(proxy)
try:
    req = urllib.request.Request(f"{BASE}/personal/session")
    with opener.open(req, timeout=30) as resp:
        code = resp.status
except urllib.error.HTTPError as e:
    code = e.code
print(f"authenticated probe via ZAP proxy: HTTP {code}")
if code != 200:
    print("FAIL: authenticated context did not produce an authenticated 200 response")
    sys.exit(1)

targets = ["/organization", "/organization/vehicles", "/organization/quotes", "/organization/inventory", "/personal/session"]
scan_ids = []
for path in targets:
    scan_id = api_result(
        "spider/action/scanAsUser",
        {"contextId": context_id, "userId": user_id, "url": f"{BASE}{path}"},
    )
    scan_ids.append(str(scan_id))
for _ in range(60):
    done = all(str(api_result("spider/view/status", {"scanId": s})) == "100" for s in scan_ids)
    if done:
        break
    time.sleep(5)
for _ in range(60):
    if str(api_result("pscan/view/recordsToScan")) == "0":
        break
    time.sleep(5)
alerts = api_result("core/view/alerts", {"baseurl": BASE})
out = os.environ.get("ZAP_AUTH_REPORT", "zap-auth-report.json")
with open(out, "w", encoding="utf-8") as fh:
    json.dump(alerts, fh, indent=2)
risks = {}
for a in alerts:
    risks[a.get("risk")] = risks.get(a.get("risk"), 0) + 1
print("alerts:", json.dumps(risks))
if risks.get("High", 0) or risks.get("Medium", 0):
    print("FAIL: High/Medium alerts present in authenticated scan")
    sys.exit(2)
print("PASS: authenticated passive scan completed without High/Medium alerts")
