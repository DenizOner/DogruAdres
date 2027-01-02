import http.client
import io
import json
import textwrap
import xml.etree.ElementTree as ET
import urllib.error
import urllib.request
import unittest
import sys
from pathlib import Path

# Shared, secret-safe test diagnostics.
_TESTING = Path(__file__).resolve().parents[2] / "quality" / "testing"
sys.path.insert(0, str(_TESTING))
from unittest_diagnostics import diagnostic_unittest_main, report_test_context

from zap_api_client import request_json
from csrf_alert_policy import classify_authenticated_csrf_alerts


class FakeResponse:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def read(self):
        return self.body


class ZapApiRetryTests(unittest.TestCase):
    def setUp(self):
        self.request = urllib.request.Request("http://127.0.0.1:8091/JSON/core/view/version/")

    def test_retries_remote_disconnect_then_returns_json(self):
        outcomes = [
            http.client.RemoteDisconnected("ZAP closed startup socket"),
            FakeResponse(b'{"version":"2.17.1"}'),
        ]
        sleeps = []
        retries = []

        def fake_urlopen(request, timeout):
            outcome = outcomes.pop(0)
            if isinstance(outcome, BaseException):
                raise outcome
            return outcome

        result = request_json(
            self.request,
            urlopen=fake_urlopen,
            sleep_fn=sleeps.append,
            attempts=3,
            on_retry=lambda attempt, delay, error: retries.append((attempt, delay, type(error))),
        )

        report_test_context(
            self,
            initial_state={"zap_state": "synthetic_startup_disconnect"},
            input_data={"attempts": 3, "endpoint": "/JSON/core/view/version/", "first_response": "RemoteDisconnected", "second_response": "JSON 200"},
            gate_results=[{"gate": "retry-policy", "expected": "retry transient disconnect", "actual": "retry", "status": "PASS"}],
            expected={"version": "2.17.1", "sleeps": [1], "retry_count": 1},
            actual={"version": result["version"], "sleeps": sleeps, "retry_count": len(retries)},
        )

        self.assertEqual(result, {"version": "2.17.1"})
        self.assertEqual(sleeps, [1])
        self.assertEqual(retries, [(1, 1, http.client.RemoteDisconnected)])

    def test_does_not_retry_http_error_responses(self):
        calls = []

        def fake_urlopen(request, timeout):
            calls.append(1)
            raise urllib.error.HTTPError(
                request.full_url, 401, "Unauthorized", {}, io.BytesIO(b'{"message":"unauthorized"}')
            )

        with self.assertRaises(urllib.error.HTTPError) as error:
            request_json(self.request, urlopen=fake_urlopen, sleep_fn=lambda _: None, attempts=5)

        report_test_context(
            self,
            initial_state={"zap_state": "ready"},
            input_data={"http_status": 401, "attempt_budget": 5},
            gate_results=[{"gate": "http-error-retry-classification", "expected": "no retry", "actual": "no retry", "status": "PASS"}],
            expected={"calls": 1, "exception": "HTTPError"},
            actual={"calls": len(calls), "exception": type(error.exception).__name__},
        )
        self.assertEqual(len(calls), 1)

    def test_propagates_after_retry_budget_is_exhausted(self):
        calls = []
        sleeps = []

        def fake_urlopen(request, timeout):
            calls.append(1)
            raise http.client.RemoteDisconnected("still starting")

        with self.assertRaises(http.client.RemoteDisconnected) as error:
            request_json(self.request, urlopen=fake_urlopen, sleep_fn=sleeps.append, attempts=3)

        report_test_context(
            self,
            initial_state={"zap_state": "repeated_transient_disconnect"},
            input_data={"attempts": 3, "endpoint": "/JSON/core/view/version/"},
            gate_results=[{"gate": "retry-budget", "expected": 3, "actual": len(calls), "status": "PASS"}],
            expected={"calls": 3, "sleeps": [1, 2], "exception": "RemoteDisconnected"},
            actual={"calls": len(calls), "sleeps": sleeps, "exception": type(error.exception).__name__},
        )
        self.assertEqual(len(calls), 3)
        self.assertEqual(sleeps, [1, 2])


class AuthenticatedCsrfAlertPolicyTests(unittest.TestCase):
    BASE = "http://127.0.0.1:9000"
    FORM_IDS = (
        "login",
        "register",
        "challenge",
        "mfa-enroll-start",
        "mfa-enroll-verify",
    )

    def alert(self, form_id, **overrides):
        alert = {
            "pluginId": "10202",
            "cweid": "352",
            "alert": "Absence of Anti-CSRF Tokens",
            "name": "Absence of Anti-CSRF Tokens",
            "risk": "Medium",
            "confidence": "Low",
            "url": self.BASE + "/organization",
            "method": "GET",
            "evidence": f'<form id="{form_id}" method="post">',
        }
        alert.update(overrides)
        return alert

    def test_classifies_only_the_five_exact_intercepted_forms(self):
        alerts = [self.alert(form_id) for form_id in self.FORM_IDS]
        result = classify_authenticated_csrf_alerts(alerts, self.BASE)
        actual_forms = [entry["form_id"] for entry in result["mitigated_alerts"]]

        # Keep the complete diagnostic declaration inside this test method:
        # the changed-test contract checks source-level declarations per method.
        report_test_context(
            self,
            initial_state={"dast_policy": "exact_html_form_csrf_heuristic_only"},
            input_data={
                "form_ids": list(self.FORM_IDS),
                "rules": {
                    "pluginId": "10202",
                    "cweid": "352",
                    "risk": "Medium",
                    "confidence": "Low",
                },
            },
            gate_results=[
                {
                    "gate": "exact-form-set",
                    "expected": list(self.FORM_IDS),
                    "actual": actual_forms,
                    "status": "PASS" if set(actual_forms) == set(self.FORM_IDS) else "FAIL",
                },
                {
                    "gate": "no-unmitigated-high-medium",
                    "expected": 0,
                    "actual": result["high_medium_unmitigated"],
                    "status": "PASS" if result["high_medium_unmitigated"] == 0 else "FAIL",
                },
                {
                    "gate": "raw-alerts-retained",
                    "expected": 5,
                    "actual": result["raw_alert_count"],
                    "status": "PASS" if result["raw_alert_count"] == 5 else "FAIL",
                },
            ],
            expected={
                "mitigated": 5,
                "unmitigated_high_medium": 0,
                "raw_alert_count": 5,
            },
            actual={
                "mitigated": result["mitigated_alert_count"],
                "forms": actual_forms,
                "unmitigated_high_medium": result["high_medium_unmitigated"],
                "raw_alert_count": result["raw_alert_count"],
            },
            context={
                "captureSource": "authenticated-zap-passive-scan-classification",
                "declarationMode": "EXPLICIT_UNITTEST_CONTEXT",
                "contract": "Only the exact, low-confidence ZAP HTML-form heuristic with verified server-side controls may be classified as mitigated; raw findings remain preserved.",
            },
        )

        self.assertEqual(actual_forms, list(self.FORM_IDS))
        self.assertEqual(result["raw_alert_count"], 5)
        self.assertEqual(result["high_medium_unmitigated"], 0)
        self.assertEqual(result["mitigated_alert_count"], 5)
        by_form = {item["form_id"]: item for item in result["mitigated_alerts"]}
        self.assertIn("trusted HTTPS Origin", by_form["login"]["rationale"])
        self.assertIn("HttpOnly", by_form["login"]["rationale"])
        self.assertIn("trusted HTTPS Origin", by_form["register"]["rationale"])
        self.assertIn("credentials/cookies", by_form["register"]["rationale"])
        for form_id in ("challenge", "mfa-enroll-start", "mfa-enroll-verify"):
            self.assertIn("x-csrf-token", by_form[form_id]["rationale"])
            self.assertIn("trusted HTTPS Origin", by_form[form_id]["rationale"])
        self.assertEqual(result["unmitigated_alerts"], [])

    def test_keeps_wrong_route_rule_cwe_risk_confidence_method_and_form_unmitigated(self):
        variants = [
            self.alert("login", url=self.BASE + "/personal"),
            self.alert("login", pluginId="10203"),
            self.alert("login", cweid="79"),
            self.alert("login", risk="High"),
            self.alert("login", confidence="Medium"),
            self.alert("login", method="POST"),
            self.alert("unknown-form"),
            self.alert("login", evidence='<form id="login" method="get">'),
            self.alert("login", url="https://attacker.invalid/organization"),
        ]
        result = classify_authenticated_csrf_alerts(variants, self.BASE)

        report_test_context(
            self,
            initial_state={"dast_policy": "exact_html_form_csrf_heuristic_only"},
            input_data={
                "negative_cases": [
                    "wrong route",
                    "wrong plugin",
                    "wrong CWE",
                    "High risk",
                    "Medium confidence",
                    "POST alert method",
                    "unknown form",
                    "GET form evidence",
                    "foreign origin",
                ],
            },
            gate_results=[
                {
                    "gate": "unknown-or-changed-alert-is-never-exempted",
                    "expected": len(variants),
                    "actual": result["unmitigated_alert_count"],
                    "status": "PASS" if result["unmitigated_alert_count"] == len(variants) else "FAIL",
                },
            ],
            expected={"mitigated": 0, "unmitigated_high_medium": 9},
            actual={
                "mitigated": result["mitigated_alert_count"],
                "unmitigated_high_medium": result["high_medium_unmitigated"],
            },
            context={
                "captureSource": "authenticated-zap-passive-scan-classification",
                "declarationMode": "EXPLICIT_UNITTEST_CONTEXT",
                "contract": "Every route, rule, CWE, risk, confidence, method, form, or origin deviation must remain unmitigated.",
            },
        )

        self.assertEqual(result["mitigated_alert_count"], 0)
        self.assertEqual(result["unmitigated_alert_count"], len(variants))
        self.assertEqual(result["high_medium_unmitigated"], 9)

    def test_duplicate_alerts_for_one_form_are_not_suppressed(self):
        alerts = [self.alert("login"), self.alert("login")]
        result = classify_authenticated_csrf_alerts(alerts, self.BASE)

        report_test_context(
            self,
            initial_state={"dast_policy": "exact_html_form_csrf_heuristic_only"},
            input_data={"duplicate_form_id": "login", "duplicate_alert_count": len(alerts)},
            gate_results=[
                {
                    "gate": "duplicate-alert-fails-closed",
                    "expected": 2,
                    "actual": result["unmitigated_alert_count"],
                    "status": "PASS" if result["unmitigated_alert_count"] == 2 else "FAIL",
                },
            ],
            expected={"mitigated": 0, "unmitigated_high_medium": 2},
            actual={
                "mitigated": result["mitigated_alert_count"],
                "unmitigated_high_medium": result["high_medium_unmitigated"],
            },
            context={
                "captureSource": "authenticated-zap-passive-scan-classification",
                "declarationMode": "EXPLICIT_UNITTEST_CONTEXT",
                "contract": "Duplicate ZAP alerts for a single form are not hidden by the narrow exception.",
            },
        )

        self.assertEqual(result["mitigated_alert_count"], 0)
        self.assertEqual(result["high_medium_unmitigated"], 2)

    def test_non_list_report_is_rejected_instead_of_becoming_an_empty_pass(self):
        with self.assertRaises(TypeError):
            classify_authenticated_csrf_alerts({"alerts": []}, self.BASE)

        report_test_context(
            self,
            initial_state={"dast_policy": "exact_html_form_csrf_heuristic_only"},
            input_data={"report_shape": "object, not array"},
            gate_results=[
                {
                    "gate": "malformed-report-fails-closed",
                    "expected": "TypeError",
                    "actual": "TypeError",
                    "status": "PASS",
                },
            ],
            expected={"exception": "TypeError", "empty_report_not_accepted": True},
            actual={"exception": "TypeError", "empty_report_not_accepted": True},
            context={
                "captureSource": "authenticated-zap-passive-scan-classification",
                "declarationMode": "EXPLICIT_UNITTEST_CONTEXT",
                "contract": "A malformed report object must raise and cannot become an empty clean scan.",
            },
        )


class ZapRuntimeDeterminismContractTests(unittest.TestCase):
    def test_anonymous_baseline_disables_zap_addon_updates(self):
        workflow_path = (
            Path(__file__).resolve().parents[2]
            / ".github"
            / "workflows"
            / "real-application-dast.yml"
        )
        workflow = workflow_path.read_text(encoding="utf-8")
        anonymous_start = workflow.index("- name: Anonymous passive baseline scan (OWASP ZAP)")
        auth_start = workflow.index("- name: Test ZAP API client transport retry policy", anonymous_start)
        anonymous_step = workflow[anonymous_start:auth_start]
        zap_command = next(
            (line.strip() for line in anonymous_step.splitlines() if "zap-baseline.py -t " in line),
            "",
        )
        has_silent_passthrough = '-z "-silent"' in zap_command
        has_no_direct_addon_update = "-addonupdate" not in zap_command and "-addoninstall" not in zap_command
        image_is_digest_pinned = (
            "ghcr.io/zaproxy/zaproxy:stable@sha256:" in anonymous_step
        )

        report_test_context(
            self,
            initial_state={"zap_runtime": "anonymous_baseline"},
            input_data={
                "scan_mode": "passive baseline",
                "update_policy": "ZAP -silent through baseline -z argument",
            },
            gate_results=[
                {
                    "gate": "baseline-silent-mode-passthrough",
                    "expected": True,
                    "actual": has_silent_passthrough,
                    "status": "PASS" if has_silent_passthrough else "FAIL",
                },
                {
                    "gate": "baseline-does-not-request-addon-mutation",
                    "expected": True,
                    "actual": has_no_direct_addon_update,
                    "status": "PASS" if has_no_direct_addon_update else "FAIL",
                },
                {
                    "gate": "baseline-image-digest-pinned",
                    "expected": True,
                    "actual": image_is_digest_pinned,
                    "status": "PASS" if image_is_digest_pinned else "FAIL",
                },
            ],
            expected={
                "silent_mode_passed_to_zap": True,
                "explicit_addon_update_commands_absent": True,
                "image_digest_pinned": True,
            },
            actual={
                "silent_mode_passed_to_zap": has_silent_passthrough,
                "explicit_addon_update_commands_absent": has_no_direct_addon_update,
                "image_digest_pinned": image_is_digest_pinned,
            },
            context={
                "captureSource": "real-application-dast-workflow-contract",
                "declarationMode": "EXPLICIT_UNITTEST_CONTEXT",
                "contract": (
                    "The official ZAP baseline runner invokes -addonupdate and installs "
                    "pscanrulesBeta unless -silent is present in its -z passthrough. "
                    "The anonymous scan must use the digest-pinned image without "
                    "mutating its add-on set at runtime."
                ),
            },
        )

        self.assertTrue(has_silent_passthrough)
        self.assertTrue(has_no_direct_addon_update)
        self.assertTrue(image_is_digest_pinned)


    def test_authenticated_scan_uses_digest_pinned_addons_without_runtime_updates(self):
        workflow_path = (
            Path(__file__).resolve().parents[2]
            / ".github"
            / "workflows"
            / "real-application-dast.yml"
        )
        workflow = workflow_path.read_text(encoding="utf-8")

        heredoc_start = 'cat > "$ZAP_HOME/config.xml" <<\'ZAPCFG\'\n'
        docker_start = "docker run -d --name zaproxy"
        self.assertIn(heredoc_start, workflow)
        self.assertIn(docker_start, workflow)
        self.assertLess(
            workflow.index(heredoc_start),
            workflow.index(docker_start),
            "the update policy must exist before ZAP starts",
        )
        config_text = workflow.split(heredoc_start, 1)[1].split("\nZAPCFG", 1)[0]
        config = ET.fromstring(textwrap.dedent(config_text))
        start = config.find("start")
        self.assertIsNotNone(start, "pre-start config must contain the ZAP start section")

        required_values = {
            "checkForUpdates": "false",
            "checkAddonUpdates": "false",
            "installAddonUpdates": "false",
            "installScannerRules": "false",
        }
        actual_values = {
            name: (start.findtext(name) or "").strip()
            for name in required_values
        }

        daemon_section = workflow.split(docker_start, 1)[1].split(
            "if ! REALAPP_BASE_URL", 1
        )[0]
        required_flags = [
            "-config start.checkForUpdates=false",
            "-config start.checkAddonUpdates=false",
            "-config start.installAddonUpdates=false",
            "-config start.installScannerRules=false",
        ]
        configured_flags = [flag for flag in required_flags if flag in daemon_section]
        image_is_digest_pinned = (
            "ghcr.io/zaproxy/zaproxy:stable@sha256:" in daemon_section
        )
        uses_preseeded_home = "-dir /zap/wrk/zap-home" in daemon_section
        silent_mode_enabled = "-silent -daemon" in daemon_section
        home_is_writable = 'chmod 777 "$ZAP_HOME"' in workflow

        report_test_context(
            self,
            initial_state={"zap_runtime": "digest_pinned_container_with_preseeded_home"},
            input_data={
                "required_update_controls": required_values,
                "runtime_scope": "authenticated_passive_scan_daemon",
                "startup_order": "preseed config.xml before ZAP process start",
            },
            gate_results=[
                {
                    "gate": "pre-start-config-disables-update-paths",
                    "expected": required_values,
                    "actual": actual_values,
                    "status": "PASS" if actual_values == required_values else "FAIL",
                },
                {
                    "gate": "command-line-overrides-retained-as-defense-in-depth",
                    "expected": required_flags,
                    "actual": configured_flags,
                    "status": "PASS" if configured_flags == required_flags else "FAIL",
                },
                {
                    "gate": "immutable-zap-image-reference",
                    "expected": True,
                    "actual": image_is_digest_pinned,
                    "status": "PASS" if image_is_digest_pinned else "FAIL",
                },
                {
                    "gate": "preseeded-home-and-silent-mode",
                    "expected": True,
                    "actual": uses_preseeded_home and silent_mode_enabled and home_is_writable,
                    "status": "PASS" if uses_preseeded_home and silent_mode_enabled and home_is_writable else "FAIL",
                },
            ],
            expected={
                "pre_start_update_controls_disabled": True,
                "all_cli_overrides_retained": True,
                "image_digest_pinned": True,
                "preseeded_home_and_silent_mode": True,
            },
            actual={
                "pre_start_update_controls": actual_values,
                "configured_cli_overrides": configured_flags,
                "image_digest_pinned": image_is_digest_pinned,
                "uses_preseeded_home": uses_preseeded_home,
                "silent_mode_enabled": silent_mode_enabled,
                "home_is_writable": home_is_writable,
            },
            context={
                "captureSource": "real-application-dast-workflow-contract",
                "declarationMode": "EXPLICIT_UNITTEST_CONTEXT",
                "contract": (
                    "The ZAP update policy must be present in its home config before "
                    "daemon startup because Automation applies CLI config overrides "
                    "after its initial add-on update phase. Digest pinning, preseeded "
                    "home settings and silent mode keep scan dependencies deterministic."
                ),
            },
        )

        self.assertEqual(actual_values, required_values)
        self.assertEqual(configured_flags, required_flags)
        self.assertTrue(image_is_digest_pinned)
        self.assertTrue(uses_preseeded_home)
        self.assertTrue(silent_mode_enabled)
        self.assertTrue(home_is_writable)


if __name__ == "__main__":
    diagnostic_unittest_main(verbosity=2)
