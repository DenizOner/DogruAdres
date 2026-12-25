import http.client
import io
import json
import urllib.error
import urllib.request
import unittest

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

        with self.assertRaises(urllib.error.HTTPError):
            request_json(self.request, urlopen=fake_urlopen, sleep_fn=lambda _: None, attempts=5)

        self.assertEqual(len(calls), 1)

    def test_propagates_after_retry_budget_is_exhausted(self):
        calls = []
        sleeps = []

        def fake_urlopen(request, timeout):
            calls.append(1)
            raise http.client.RemoteDisconnected("still starting")

        with self.assertRaises(http.client.RemoteDisconnected):
            request_json(self.request, urlopen=fake_urlopen, sleep_fn=sleeps.append, attempts=3)

        self.assertEqual(len(calls), 3)
        self.assertEqual(sleeps, [1, 2])


if __name__ == "__main__":
    unittest.main(verbosity=2)
