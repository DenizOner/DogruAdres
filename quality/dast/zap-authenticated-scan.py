#!/usr/bin/env python3
"""Authenticated passive ZAP scan against the real Medusa server.

Talks to the ZAP daemon API directly (http://127.0.0.1:8090/JSON/...) with
the X-ZAP-API-Key header instead of the zapv2 client library: zapv2 sends
API calls through the proxy with Host \"zap\", which the daemon's API
address restrictions reject. Direct calls keep Host = 127.0.0.1:8090,
matching the daemon's permitted-address config.

Flow: create context -> httpAuthentication (real /personal/session login)
-> user + credentials -> forced user -> probe through the proxy must
return 200 (loopback-only) -> spider protected endpoints -> wait passive
scan -> export alerts. Exit 2 on High/Medium alerts, 1 on setup/auth
failure. The session token/cookie values are never printed.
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
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode())


def api_result(path: str, params: dict | None = None):
    out = api(path, params)
    return out.get("Result", out)


# wait for daemon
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

ctx = "realapp-auth"
try:
    api_result("contexts/action/newContext", {"contextName": ctx})
except Exception:
    pass  # context may already exist on daemon reuse
method_params = json.dumps(
    {
        "loginURL": f"{BASE}/personal/session",
        "loginPostData": json.dumps({"email": EMAIL, "password": PASSWORD}),
        "authHeaderName": "Authorization",
    }
)
api_result(
    "authentication/action/setAuthenticationMethod",
    {"contextName": ctx, "authMethodName": "httpAuthentication", "authMethodParams": method_params},
)
user_id = api_result("users/action/newUser", {"contextName": ctx, "name": "realapp-owner"})
api_result(
    "users/action/setAuthenticationCredentials",
    {
        "contextName": ctx,
        "userId": user_id,
        "credentials": json.dumps({"user": EMAIL, "pass": PASSWORD}),
    },
)
api_result("users/action/setUserEnabled", {"contextName": ctx, "userId": user_id, "enabled": "true"})
api_result("forcedUser/action/setForcedUser", {"contextName": ctx, "userId": user_id})
api_result("contexts/action/setContextInScope", {"contextName": ctx, "inScope": "true"})
api_result("contexts/action/includeInContext", {"contextName": ctx, "regex": BASE.replace(".", r"\.") + ".*"})
api_result("contexts/action/excludeFromContext", {"contextName": ctx, "regex": BASE.replace(".", r"\.") + "/health"})

# Prove the context really authenticates through the ZAP proxy.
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
for path in targets:
    api_result("spider/action/scan", {"url": f"{BASE}{path}", "contextName": ctx, "userId": user_id})
for _ in range(60):
    status = api_result("pscan/view/recordsToScan")
    if str(status) == "0":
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
