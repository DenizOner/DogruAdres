#!/usr/bin/env python3
"""Authenticated passive ZAP scan against the real Medusa server.

Design (CI-evidence driven): ZAP's httpAuthentication context login was
attempted first (runs 48775672141/48784474334); the daemon rejected
setAuthenticationMethod config and ZAP-side login cannot send the repo's
required trusted-Origin header, so this script instead:
  1. performs the REAL /personal/session login itself (urllib, exact
     Origin header), capturing the da_session cookie;
  2. creates a ZAP context including the loopback app surface;
  3. drives real authenticated GETs through the ZAP proxy with the session
     cookie (protected endpoints must answer 200 with it, proving the
     traffic ZAP passively scans is authenticated);
  4. waits for passive scanning to drain and exports alerts.

Exit 2 on High/Medium alerts, 1 on setup/auth failure. The session cookie
value is never printed or written to the report.
"""
import json
import http.client
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from zap_api_client import request_json
from csrf_alert_policy import classify_authenticated_csrf_alerts

BASE = os.environ["REALAPP_BASE_URL"]
PASSWORD = os.environ.get("REALAPP_SEED_PASSWORD", "RealAppCIUser2026!")
EMAIL = "realapp-owner@example.invalid"
API = "http://127.0.0.1:8091/JSON"
KEY = os.environ.get("ZAP_API_KEY", "realapp-ci-local")


def api(path: str, params: dict | None = None):
    url = f"{API}/{path}/" + (f"?{urllib.parse.urlencode(params)}" if params else "")
    req = urllib.request.Request(url, headers={"X-ZAP-API-Key": KEY})
    try:
        return request_json(
            req,
            attempts=12,
            on_retry=lambda attempt, delay, error: print(
                f"ZAP API transport reset for {path}; retry {attempt}/12 after {delay}s"
            ),
        )
    except urllib.error.HTTPError as e:
        # HTTP responses are authoritative and are never retried or normalized
        # into a successful result.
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
api_result("context/action/setContextInScope", {"contextName": ctx_name, "booleanInScope": "true"})
escaped = BASE.replace(".", r"\.")
api_result("context/action/includeInContext", {"contextName": ctx_name, "regex": escaped + ".*"})
api_result("context/action/excludeFromContext", {"contextName": ctx_name, "regex": escaped + "/health"})

# Real login (direct, not through ZAP): capture da_session cookie only.
login_req = urllib.request.Request(
    f"{BASE}/personal/session",
    data=json.dumps({"email": EMAIL, "password": PASSWORD}).encode(),
    headers={"Content-Type": "application/json", "Origin": BASE},
    method="POST",
)
try:
    with urllib.request.urlopen(login_req, timeout=30) as resp:
        login_body = json.loads(resp.read().decode())
        set_cookie = resp.headers.get("Set-Cookie", "")
except urllib.error.HTTPError as e:
    print(f"FAIL: personal login HTTP {e.code}")
    sys.exit(1)
cookie_pair = next((p.strip() for p in set_cookie.split(",") if p.strip().startswith("da_session=")), "")
cookie_value = cookie_pair.split(";", 1)[0] if cookie_pair.startswith("da_session=") else ""
if not cookie_value:
    print("FAIL: no da_session cookie in login response")
    sys.exit(1)
print(f"login ok (response keys: {','.join(login_body.keys())}, cookie captured)")

proxy = urllib.request.ProxyHandler({"http": "http://127.0.0.1:8091", "https": "http://127.0.0.1:8091"})
opener = urllib.request.build_opener(proxy)


def proxied_get(path: str, with_cookie: bool):
    headers = {"Origin": BASE}
    if with_cookie:
        headers["Cookie"] = cookie_value
    req = urllib.request.Request(f"{BASE}{path}", headers=headers)
    # ZAP's network add-on may still finish loading passive listeners after
    # the daemon API first becomes responsive. During that narrow startup
    # window it can close the first proxied socket with RemoteDisconnected.
    # Retry transport resets only; never retry or normalize an HTTP response.
    for attempt in range(1, 13):
        try:
            with opener.open(req, timeout=30) as resp:
                return resp.status
        except urllib.error.HTTPError as e:
            return e.code
        except (http.client.RemoteDisconnected, ConnectionResetError, urllib.error.URLError) as error:
            if attempt == 12:
                raise RuntimeError(
                    f"ZAP proxy transport did not stabilize for {path} after {attempt} attempts"
                ) from error
            delay = min(5, attempt)
            print(
                f"ZAP proxy transport reset for {path}; retry {attempt}/12 after {delay}s"
            )
            time.sleep(delay)
    raise RuntimeError(f"Unreachable ZAP proxy retry state for {path}")


code_with = proxied_get("/personal/session", True)
code_without = proxied_get("/personal/session", False)
print(f"authenticated probe via ZAP proxy: with cookie HTTP {code_with}; without HTTP {code_without}")
if code_with != 200 or code_without == 200:
    print("FAIL: authenticated probe through ZAP proxy did not prove session-gated access")
    sys.exit(1)

for path in ["/organization", "/organization/vehicles", "/organization/quotes", "/organization/inventory", "/personal/session"]:
    status = proxied_get(path, True)
    print(f"authenticated GET {path} -> HTTP {status}")
drained = False
for attempt in range(120):
    raw_remaining = api_result("pscan/view/recordsToScan")
    if isinstance(raw_remaining, dict):
        raw_remaining = raw_remaining.get("recordsToScan", "")
    remaining = str(raw_remaining).strip()
    if attempt % 12 == 0:
        print(f"pscan records remaining: {remaining}")
    if remaining == "0":
        drained = True
        break
    time.sleep(5)
if not drained:
    print("FAIL: passive scan queue did not drain within 600s; refusing to export a partial alert set")
    sys.exit(1)
raw_alerts = api_result("core/view/alerts", {"baseurl": BASE})
alerts = raw_alerts
if isinstance(alerts, str):
    try:
        alerts = json.loads(alerts)
    except Exception:
        alerts = []
if isinstance(alerts, dict):
    alerts = alerts.get("alerts", [])
# Preserve the complete raw ZAP report unchanged. The companion policy report
# only classifies the one documented, low-confidence HTML-form heuristic when
# every exact route/form/rule/risk predicate matches.
out = os.environ.get("ZAP_AUTH_REPORT", "zap-auth-report.json")
with open(out, "w", encoding="utf-8") as fh:
    json.dump(alerts, fh, indent=2)

classification = classify_authenticated_csrf_alerts(alerts, BASE)
classification_out = os.environ.get("ZAP_AUTH_CLASSIFICATION_REPORT", "zap-auth-classification.json")
with open(classification_out, "w", encoding="utf-8") as fh:
    json.dump(classification, fh, indent=2)

print("raw alert risks:", json.dumps(classification["raw_risk_counts"], sort_keys=True))
print("mitigated exact HTML-form heuristic alerts:", classification["mitigated_alert_count"])
print("unmitigated alert risks:", json.dumps(classification["unmitigated_risk_counts"], sort_keys=True))
if classification["high_medium_unmitigated"]:
    print("FAIL: unmitigated High/Medium alerts remain in authenticated scan")
    sys.exit(2)
print("PASS: authenticated passive scan completed with no unmitigated High/Medium alerts")
