"""Regression tests for shared Python test diagnostics."""
import unittest
from unittest.mock import patch

from unittest_diagnostics import (
    _record_assertion,
    _snapshot,
    _ensure_test_context,
    _CONTEXT,
    _FIXTURE_CAPTURED,
    report_test_context,
    diagnostic_unittest_main,
)

class TestUnittestDiagnostics(unittest.TestCase):
    def test_snapshot_redacts_sensitive_values_and_bounds_nested_data(self):
        report_test_context(
            self,
            initial_state={"fixture": "synthetic"},
            input_data={"password": "not-for-logs", "attempt": 2},
            gate_results=[],
            expected={"password": "[REDACTED]"},
            actual={"password": "[REDACTED]"},
        )
        result = _snapshot({
            "password": "not-for-logs",
            "connection": "postgres://synthetic:secret-value@localhost/test",
            "message": "password=secret-value api_token=fake-token-value",
            "nested": {"api_token": "fake-token-value"},
            "items": list(range(100)),
        })
        self.assertEqual(result["password"], "[REDACTED]")
        self.assertEqual(_snapshot("password=secret-value").split("=")[-1], "[REDACTED]")
        for scheme in ("postgres", "postgresql", "mysql", "redis", "mongodb", "https"):
            self.assertNotIn("secret-value", _snapshot(f"{scheme}://synthetic:secret-value@localhost/test"))
        self.assertEqual(result["nested"]["api_token"], "[REDACTED]")
        self.assertEqual(result["items"]["length"], 100)
        self.assertEqual(len(result["items"]["values"]), 20)


    def test_automatic_context_captures_setup_fixture_state(self):
        report_test_context(
            self,
            initial_state={"fixture": "automatic context"},
            input_data={"scenario": "test fixture fields captured"},
            gate_results=[],
            expected={"fixtureSnapshot": True},
            actual={"fixtureSnapshot": True},
        )
        # unittest setUp has completed before the test method begins, so the
        # instance fixture exists before the first assertion triggers capture.
        self.organization = {
            "id": "synthetic-test-org",
            "password": "synthetic-test-password",
        }
        declared = _ensure_test_context(self)
        self.assertEqual(declared["inputData"]["scenario"], "test fixture fields captured")
        self.assertEqual(declared["inputData"]["testFixture"]["organization"]["id"], "synthetic-test-org")
        self.assertEqual(declared["inputData"]["testFixture"]["organization"]["password"], "[REDACTED]")

        class FixtureCase:
            def __init__(self):
                self.organization = {
                    "id": "synthetic-org",
                    "password": "not-for-logs",
                    "role": "buyer",
                }

            def id(self):
                return "FixtureCase.test_automatic_context"

        fixture = FixtureCase()
        captured = _ensure_test_context(fixture)
        self.assertEqual(captured["inputData"]["testFixture"]["organization"]["id"], "synthetic-org")
        self.assertEqual(captured["inputData"]["testFixture"]["organization"]["password"], "[REDACTED]")
        _CONTEXT.pop(id(fixture), None)
        _FIXTURE_CAPTURED.discard(id(fixture))

    def test_assert_raises_context_preserves_exception_attribute(self):
        report_test_context(
            self,
            initial_state={"fixture": "assertRaises context"},
            input_data={"raisedType": "ValueError"},
            gate_results=[],
            expected={"exceptionAttributeAvailable": True},
            actual={"exceptionAttributeAvailable": True},
        )
        with self.assertRaises(ValueError) as context:
            raise ValueError("synthetic context exception")
        self.assertEqual(str(context.exception), "synthetic context exception")

    def test_assertion_gate_records_expected_actual_and_failure_context(self):
        report_test_context(
            self,
            initial_state={"fixture": "assertion-record"},
            input_data={"assertion": "assertEqual", "actual": 200, "expected": 403},
            gate_results=[],
            expected={"gateStatus": "FAIL"},
            actual={"gateStatus": "FAIL"},
        )
        records = []
        synthetic_error = AssertionError("synthetic assertion mismatch")
        with patch("unittest_diagnostics._append", side_effect=lambda event, fields=None: records.append((event, fields))):
            _record_assertion("assertEqual", (200, 403), "FAIL", synthetic_error)
        self.assertEqual(len(records), 1)
        event, payload = records[0]
        self.assertEqual(event, "GATE_RESULT")
        self.assertEqual(payload["expected"], 403)
        self.assertEqual(payload["actual"], 200)
        self.assertEqual(payload["status"], "FAIL")
        self.assertIn("synthetic assertion mismatch", payload["error"]["message"])

if __name__ == "__main__":
    diagnostic_unittest_main(verbosity=2)
