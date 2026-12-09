import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  vus: Number(__ENV.K6_VUS || 5),
  duration: __ENV.K6_DURATION || "10s",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
    checks: ["rate>0.99"],
  },
};

export default function () {
  const baseUrl = __ENV.K6_BASE_URL || "http://127.0.0.1:9000";
  const res = http.get(`${baseUrl}/health`);
  check(res, {
    "status is 200": (r) => r.status === 200,
  });
  sleep(0.2);
}
