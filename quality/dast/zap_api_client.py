import http.client
import json
import time
import urllib.error
import urllib.request


def request_json(
    request,
    *,
    urlopen=None,
    sleep_fn=None,
    attempts=12,
    on_retry=None,
    timeout=30,
):
    """Fetch a JSON ZAP API response, retrying transient transport resets only.

    HTTP error responses (401/403/404/5xx) are never retried here: callers
    must see the actual response and decide whether it is an error. The retry
    budget is only for connection-level failures that can happen while ZAP
    is still bringing its add-ons and passive scanners online.

    ``urlopen`` and ``sleep_fn`` are injectable so the retry policy can be
    tested without a live ZAP daemon or wall-clock sleeps.
    """
    if not isinstance(attempts, int) or attempts < 1:
        raise ValueError("attempts must be a positive integer")

    opener = urlopen or urllib.request.urlopen
    sleeper = sleep_fn or time.sleep
    transient_errors = (
        http.client.RemoteDisconnected,
        ConnectionResetError,
        TimeoutError,
        urllib.error.URLError,
    )

    for attempt in range(1, attempts + 1):
        try:
            with opener(request, timeout=timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError:
            # HTTP status responses are not transport resets.
            raise
        except transient_errors as error:
            if attempt >= attempts:
                raise
            delay = min(5, attempt)
            if on_retry is not None:
                on_retry(attempt, delay, error)
            sleeper(delay)

    raise RuntimeError("Unreachable ZAP API retry state")
