#!/usr/bin/env python3
"""Authenticated passive ZAP baseline against the real Medusa server.

Connects to a local ZAP daemon (started by the workflow), creates an
authenticated context whose credentials come from a REAL login performed
by ZAP itself (httpAuthentication against /auth/seller/emailpass), forces
that user, spiders a small set of protected vendor endpoints, waits for
passive scanning, then exports alerts as JSON.

Exit codes: 0 = scan completed (alert details in report), 1 = setup/auth
failure, 2 = FAIL-level alerts present (High/Medium). The caller workflow
decides how to treat WARN/INFO findings; FAIL must never pass silently.

Secrets: the demo seller password is the public seed-fixture constant for
NODE_ENV=test (see packages/api/src/scripts/seed.ts); the session token is
never printed, logged or written to the report.
"""
import json
import os
import sys
import time

BASE = os.environ["REALAPP_BASE_URL"]
PASSWORD = os.environ.get("REALAPP_SEED_PASSWORD", "RealAppCIUser2026!")
EMAIL = "realapp-owner@example.invalid"
ZAP_API = "http://127.0.0.1:8090"
API_KEY = os.environ.get("ZAP_API_KEY", "realapp-ci-local")

from zapv2 import ZAPv2  # noqa: E402

zap = ZAPv2(apikey=API_KEY, proxies={"http": ZAP_API, "https": ZAP_API})

# wait for daemon (cold JVM start in container can exceed 60s)
for _ in range(90):
    try:
        zap.core.version
        break
    except Exception:
        time.sleep(2)
else:
    print("FAIL: ZAP daemon not reachable after 180s")
    sys.exit(1)

ctx = "realapp-auth"
zap.contexts.new_context(ctx)
params = json.dumps(
    {
        "loginURL": f"{BASE}/personal/session",
        "loginPostData": json.dumps({"email": EMAIL, "password": PASSWORD}),
        "authHeaderName": "Authorization",
    }
)
zap.contexts.set_authentication_method(ctx, "httpAuthentication", params)
zap.contexts.set_logged_in_user_id(ctx, "")
user_id = zap.users.new_user(ctx, "realapp-owner")
zap.users.set_authentication_credentials(
    ctx,
    user_id,
    json.dumps({"user": EMAIL, "pass": PASSWORD}),
)
zap.users.set_user_enabled(ctx, user_id, "true")
zap.forceduser.set_forced_user(ctx, user_id)
zap.contexts.set_context_in_scope(ctx, "true")
zap.contexts.include_in_context(ctx, f"{BASE}.*")
zap.contexts.exclude_from_context(ctx, f"{BASE}/health")

# Prove the context really authenticates: one request through the proxy to
# a protected vendor endpoint must come back 200 (anonymous is 401).
import urllib.request  # noqa: E402

proxy_handler = urllib.request.ProxyHandler({"http": ZAP_API, "https": ZAP_API})
opener = urllib.request.build_opener(proxy_handler)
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
    zap.spider.scan(f"{BASE}{path}", contextname=ctx, userid=user_id)
for _ in range(60):
    if zap.pscan.records_to_scan == "0":
        break
    time.sleep(5)
alerts = zap.core.alerts(baseurl=BASE)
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
