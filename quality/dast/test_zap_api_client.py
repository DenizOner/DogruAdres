import http.client
import io
import json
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


if __name__ == "__main__":
    diagnostic_unittest_main(verbosity=2)
