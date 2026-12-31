"""Narrow, evidence-backed classification for ZAP's HTML-form CSRF heuristic.

This does not remove or rewrite raw ZAP alerts. It only recognizes the exact
five JavaScript-intercepted forms in the authenticated /organization page.
Every other CWE-352 alert, form, route, method, risk or confidence remains
unmitigated and continues to fail the authenticated DAST gate.
"""
from collections import Counter
from html.parser import HTMLParser
from urllib.parse import urlsplit


FORM_CONTROLS = {
    "login": {
        "endpoint": "POST /personal/session",
        "control": "Exact trusted HTTPS Origin is required before password authentication; the issued session cookie is HttpOnly, Secure and SameSite=Strict. The browser handler sends JSON with fetch after preventDefault.",
    },
    "register": {
        "endpoint": "POST /personal/register",
        "control": "Exact trusted HTTPS Origin is required; the browser omits credentials/cookies and registration creates no canonical Person or session until native mailbox ownership is verified. The browser handler sends JSON with fetch after preventDefault.",
    },
    "challenge": {
        "endpoint": "POST /personal/challenge",
        "control": "Exact trusted HTTPS Origin, the short-lived HttpOnly/Secure/SameSite=Strict da_challenge cookie, and the challenge-bound HMAC x-csrf-token are all required before native MFA verification. The browser handler sends JSON with fetch after preventDefault.",
    },
    "mfa-enroll-start": {
        "endpoint": "POST /personal/mfa/enroll",
        "control": "Exact trusted HTTPS Origin and csrfEnrollment require a live purpose-bound enrollment session plus its server-verified x-csrf-token; the setup ticket is HttpOnly, Secure and SameSite=Strict. The browser handler sends JSON with fetch after preventDefault.",
    },
    "mfa-enroll-verify": {
        "endpoint": "POST /personal/mfa/enroll",
        "control": "Exact trusted HTTPS Origin and csrfEnrollment require a live purpose-bound enrollment session plus its server-verified x-csrf-token; the setup ticket is HttpOnly, Secure and SameSite=Strict. The browser handler sends JSON with fetch after preventDefault.",
    },
}

_ALLOWED_ALERT_NAMES = {
    "Absence of Anti-CSRF Tokens",
    "!pscanrules.noanticsrftokens.name!",
}


class _FormEvidenceParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.forms = []
        self.invalid = False

    def handle_starttag(self, tag, attrs):
        if tag.lower() != "form":
            return
        keys = [key.lower() for key, _ in attrs]
        if len(keys) != len(set(keys)):
            self.invalid = True
            return
        values = {key.lower(): value for key, value in attrs}
        self.forms.append(values)


def _origin_tuple(value):
    try:
        parsed = urlsplit(value)
        if (
            parsed.scheme not in {"https", "http"}
            or not parsed.netloc
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path not in {"", "/"}
            or parsed.query
            or parsed.fragment
        ):
            return None
        host = (parsed.hostname or "").lower()
        if parsed.scheme.lower() == "http" and not (
            host == "localhost" or host == "::1" or host.startswith("127.")
        ):
            return None
        return parsed.scheme.lower(), parsed.netloc.lower()
    except (TypeError, ValueError):
        return None


def _eligible_form_id(alert, base_url):
    if not isinstance(alert, dict):
        return None
    if str(alert.get("pluginId", "")) != "10202":
        return None
    if str(alert.get("cweid", "")) != "352":
        return None
    if alert.get("risk") != "Medium" or alert.get("confidence") != "Low":
        return None
    if str(alert.get("method", "")).upper() != "GET":
        return None
    if alert.get("name") not in _ALLOWED_ALERT_NAMES and alert.get("alert") not in _ALLOWED_ALERT_NAMES:
        return None

    expected_origin = _origin_tuple(base_url)
    alert_url = alert.get("url")
    if expected_origin is None or not isinstance(alert_url, str):
        return None
    try:
        parsed_url = urlsplit(alert_url)
    except ValueError:
        return None
    if (
        (parsed_url.scheme.lower(), parsed_url.netloc.lower()) != expected_origin
        or parsed_url.path != "/organization"
        or parsed_url.query
        or parsed_url.fragment
        or parsed_url.username is not None
        or parsed_url.password is not None
    ):
        return None

    evidence = alert.get("evidence")
    if not isinstance(evidence, str) or len(evidence) > 4096:
        return None
    parser = _FormEvidenceParser()
    try:
        parser.feed(evidence)
        parser.close()
    except Exception:
        return None
    if parser.invalid or len(parser.forms) != 1:
        return None
    form = parser.forms[0]
    form_id = form.get("id")
    if form_id not in FORM_CONTROLS or str(form.get("method", "")).lower() != "post":
        return None
    return form_id


def classify_authenticated_csrf_alerts(alerts, base_url):
    """Return a fail-closed classification while retaining every raw alert.

    A candidate is mitigated only when exactly one alert identifies each
    recognized form. Duplicate alerts are deliberately left unmitigated.
    """
    if not isinstance(alerts, list):
        raise TypeError("ZAP alerts must be a list")

    candidates = {
        index: _eligible_form_id(alert, base_url)
        for index, alert in enumerate(alerts)
    }
    counts = Counter(form_id for form_id in candidates.values() if form_id is not None)

    mitigated = []
    unmitigated = []
    unmitigated_risks = Counter()
    raw_risks = Counter()

    for index, alert in enumerate(alerts):
        risk = alert.get("risk") if isinstance(alert, dict) else None
        raw_risks[str(risk or "Unknown")] += 1
        form_id = candidates[index]
        if form_id is not None and counts[form_id] == 1:
            control = FORM_CONTROLS[form_id]
            mitigated.append({
                "alert_index": index,
                "plugin_id": "10202",
                "cwe_id": "352",
                "form_id": form_id,
                "endpoint": control["endpoint"],
                "classification": "MITIGATED_HTML_FORM_HEURISTIC",
                "rationale": control["control"],
            })
        else:
            summary = {
                "alert_index": index,
                "plugin_id": str(alert.get("pluginId", "")) if isinstance(alert, dict) else "",
                "cwe_id": str(alert.get("cweid", "")) if isinstance(alert, dict) else "",
                "risk": risk or "Unknown",
                "confidence": alert.get("confidence", "") if isinstance(alert, dict) else "",
                "url": alert.get("url", "") if isinstance(alert, dict) else "",
                "method": alert.get("method", "") if isinstance(alert, dict) else "",
                "form_id_candidate": form_id,
            }
            unmitigated.append(summary)
            unmitigated_risks[str(risk or "Unknown")] += 1

    return {
        "schema": "dogruadres-zap-authenticated-classification-v1",
        "policy": "exact-html-form-csrf-heuristic-only",
        "raw_alert_count": len(alerts),
        "raw_risk_counts": dict(raw_risks),
        "mitigated_alert_count": len(mitigated),
        "mitigated_alerts": mitigated,
        "unmitigated_alert_count": len(unmitigated),
        "unmitigated_risk_counts": dict(unmitigated_risks),
        "unmitigated_alerts": unmitigated,
        "high_medium_unmitigated": sum(
            count for risk, count in unmitigated_risks.items()
            if risk in {"High", "Medium"}
        ),
    }
