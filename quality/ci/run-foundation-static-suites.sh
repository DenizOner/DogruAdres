#!/usr/bin/env bash
# Run one exact Foundation static-test suite or API unit-test partition.
# Every suite gets a separate log and diagnostic-runner invocation. A failure
# is recorded, but does not prevent later suites in the same test group from running.
set -uo pipefail

: "${GITHUB_WORKSPACE:?GITHUB_WORKSPACE must be set by GitHub Actions}"
: "${RUNNER_TEMP:?RUNNER_TEMP must be set by GitHub Actions}"
: "${FOUNDATION_SUITE:?FOUNDATION_SUITE matrix value is required}"

ROOT="$GITHUB_WORKSPACE"
RUNNER="$ROOT/quality/testing/runner.mjs"
failed=0

run_suite() {
  local label="$1"
  shift
  local log="$RUNNER_TEMP/${label}.log"
  local started_ms finished_ms duration_ms log_bytes log_lines test_summary
  started_ms="$(date +%s%3N)"
  echo "===== START ${label} ====="
  printf '===== COMMAND %s =====\n' "$*"
  "$@" > "$log" 2>&1
  local status=$?
  finished_ms="$(date +%s%3N)"
  duration_ms=$((finished_ms-started_ms))
  log_bytes=0
  log_lines=0
  test_summary=""
  if [ -f "$log" ]; then
    log_bytes="$(wc -c < "$log" | tr -d ' ')"
    log_lines="$(wc -l < "$log" | tr -d ' ')"
    test_summary="$(grep -E '^[[:space:]]*(# )?(tests|pass|fail|cancelled|skipped|todo)[[:space:]]|^[[:space:]]*[0-9]+ (pass|fail|skip)|^Ran [0-9]+ tests' "$log" | tail -n 12 | tr '\n' ';' || true)"
  fi
  printf '===== RESULT %s: exit=%s duration_ms=%s log_bytes=%s log_lines=%s =====\n' \
    "$label" "$status" "$duration_ms" "$log_bytes" "$log_lines"
  if [ -n "$test_summary" ]; then
    printf '===== TEST SUMMARY %s: %s =====\n' "$label" "$test_summary"
  fi
  if [ "$status" -ne 0 ]; then
    echo "===== FAILURE CLASSIFICATION ${label} ====="
    grep -nE 'DA_DIAGNOSTIC_AGGREGATION_ERROR|DA_JSONL_RECOVERY|JUNIT_DIAGNOSTIC_ERROR|RUN_FIXTURE_CAPTURE_FAIL|not ok [0-9]+|AssertionError|TypeError:|ReferenceError:|SyntaxError:|ERR_[A-Z_]+' "$log" | tail -n 100 || true
    echo "===== FAILURE LOG TAIL ${label} ====="
    tail -n 100 "$log" || true
    failed=1
  fi
  if [ -f "$log" ]; then cat "$log"; fi
}

case "$FOUNDATION_SUITE" in
  admin)
    cd "$ROOT/apps/admin"
    run_suite admin-unit-coverage node "$RUNNER" -- bun test \
      src/routes/organizations/__tests__/organizations-confirm.unit.spec.tsx \
      src/routes/organizations/__tests__/organizations-tabs.unit.spec.tsx \
      src/i18n/__tests__/resource-parity.unit.spec.ts \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-admin
    ;;
  vendor)
    cd "$ROOT/apps/vendor"
    run_suite vendor-unit-coverage node "$RUNNER" -- bun test \
      src/routes/returns/__tests__/returns-page.unit.spec.ts \
      src/routes/vehicles/__tests__/vehicles-interactions.unit.spec.ts \
      src/routes/vehicles/__tests__/vehicles-page.unit.spec.ts \
      src/i18n/__tests__/resource-parity.unit.spec.ts \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-vendor
    ;;
  storefront)
    cd "$ROOT/apps/storefront"
    run_suite storefront-unit-coverage node "$RUNNER" -- bun test \
      next.config.headers.test.ts next.config.image.test.ts \
      'src/app/[locale]/(auth)/register/__tests__/password-strength.unit.spec.ts' \
      'src/app/[locale]/(auth)/register/__tests__/registration-flow.unit.spec.tsx' \
      'src/app/[locale]/(auth)/lock-screen/__tests__/lock-screen.unit.spec.tsx' \
      src/app/api/revalidate/__tests__/revalidate-utils.unit.spec.ts \
      src/components/cells/OrderCancel/__tests__/order-cancel.unit.spec.ts \
      src/components/sections/CartReview/__tests__/stripe-payment-utils.unit.spec.ts \
      src/components/sections/OrderReturnSection/__tests__/order-return.unit.spec.ts \
      src/components/sections/WelcomePage/__tests__/welcome-page.unit.spec.tsx \
      src/lib/auth/safe-workspace-return.test.ts \
      src/lib/data/__tests__/cache-tags.unit.spec.ts \
      src/lib/data/__tests__/cart-address-utils.unit.spec.ts \
      src/lib/helpers/__tests__/compare-addresses.unit.spec.ts \
      src/lib/helpers/__tests__/hreflang.unit.spec.ts \
      src/lib/helpers/__tests__/payment-session-utils.unit.spec.ts \
      src/lib/helpers/__tests__/tracking-url.unit.spec.ts \
      src/lib/helpers/get-product-price.test.ts \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-storefront-all
    ;;
  storefront-focused)
    cd "$ROOT/apps/storefront"
    run_suite storefront-lock-redirect node "$RUNNER" -- bun test \
      'src/app/[locale]/(auth)/lock-screen/__tests__/lock-screen-redirect.unit.spec.tsx' \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-storefront-lock-redirect
    run_suite storefront-locale-navigation node "$RUNNER" -- bun test \
      'src/app/[locale]/(auth)/login/__tests__/locale-navigation.unit.spec.tsx' \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-storefront-navigation
    run_suite storefront-forgot-password node "$RUNNER" -- bun test \
      'src/components/molecules/ForgotPasswordForm/__tests__/forgot-password-form.unit.spec.tsx' \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-storefront-forgot
    run_suite storefront-password-reset-action node "$RUNNER" -- bun test \
      'src/lib/data/__tests__/customer-password-reset.unit.spec.ts' \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-storefront-reset-action
    run_suite storefront-login-navigation node "$RUNNER" -- node --test \
      src/components/molecules/LoginForm/LoginForm.navigation.unit.test.mjs
    ;;
  api-unit-1|api-unit-2|api-unit-3|api-unit-4)
    cd "$ROOT/packages/api"
    export TEST_TYPE=unit
    partition="${FOUNDATION_SUITE##*-}"
    run_suite "api-domain-unit-tests-partition-${partition}-of-4" node "$RUNNER" -- bun run jest --runInBand \
      --shard="${partition}/4" --cacheDirectory="$RUNNER_TEMP/jest-api-partition-${FOUNDATION_SUITE}" \
      --coverage --coverageReporters=lcov --coverageDirectory="coverage/unit-partition-${partition}" \
      --collectCoverageFrom='src/**/*.{ts,tsx}' \
      --collectCoverageFrom='!src/**/__tests__/**' \
      --collectCoverageFrom='medusa-config.ts'
    ;;
  api-security)
    cd "$ROOT/packages/api"
    run_suite smtp-node-regressions node "$RUNNER" -- node --test \
      integration-tests/postgres/smtp-response-privacy-guard.test.mjs \
      integration-tests/postgres/diagnostic-output.test.mjs \
      integration-tests/postgres/marker-lines.test.mjs
    run_suite smtp-bun-coverage node "$RUNNER" -- bun test \
      integration-tests/postgres/smtp-response-privacy-guard.test.mjs \
      integration-tests/postgres/diagnostic-output.test.mjs \
      integration-tests/postgres/marker-lines.test.mjs \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-api-smtp
    run_suite focused-security-authorization node "$RUNNER" -- bun test ../../quality/ci/permission-effective-coverage.bun.test.mjs src/modules/dogruadres-access/__tests__/security.unit.spec.ts src/modules/dogruadres-access/__tests__/appearance-preferences.unit.spec.ts src/modules/dogruadres-access/__tests__/account-lifecycle.unit.spec.ts src/modules/dogruadres-access/authorization/__tests__/actor-email.unit.spec.ts src/infrastructure/http/__tests__/organization-authorization.unit.spec.ts src/modules/dogruadres-access/commerce/job/__tests__/job-permission.unit.spec.ts src/modules/dogruadres-access/__tests__/platform-launcher.unit.spec.ts src/modules/dogruadres-access/authorization/__tests__/permission-groups-operations.unit.spec.ts src/scripts/__tests__/task-mfa-bootstrap.unit.spec.ts src/scripts/__tests__/reviewer-execution-grant.unit.spec.ts src/scripts/__tests__/native-fixture-runtime.unit.spec.ts src/scripts/__tests__/r1-readiness.unit.spec.ts src/scripts/__tests__/r1-readback.unit.spec.ts src/scripts/__tests__/r1-activation.unit.spec.ts src/scripts/__tests__/seed-security.unit.spec.ts src/scripts/__tests__/realapp-seed.guard.unit.spec.ts --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-api-security
    run_suite isolated-company-launcher node "$RUNNER" -- bun test src/modules/dogruadres-access/__tests__/company-launcher.unit.spec.ts --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-api-company-launcher
    run_suite production-http-secret-guards node "$RUNNER" -- bun test src/infrastructure/config/__tests__/production-secrets.unit.test.ts --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-api-secrets
    ;;
  api-regressions)
    cd "$ROOT"
    run_suite orphan-governance-and-e2e node "$RUNNER" -- node --test \
      quality/governance/review-freshness-audit.test.mjs \
      quality/e2e/foundation-enroll-exit.unit.test.mjs \
      quality/e2e/foundation-divergence.unit.test.mjs \
      quality/e2e/foundation-generated-crud.unit.test.mjs \
      quality/e2e/foundation-proof.unit.test.mjs \
      quality/e2e/mfa-admin-contract.test.mjs \
      quality/e2e/person-mfa-ui-negative.unit.test.mjs \
      quality/e2e/returns-empty-line-negative.unit.test.mjs
    run_suite dashboard-csp-contract node "$RUNNER" -- node --test \
      packages/api/scripts/dashboard-csp.unit.test.mjs
    run_suite measured-observation-fences node "$RUNNER" -- node --test \
      quality/e2e/foundation-measured-observation.unit.test.mjs \
      quality/e2e/foundation-ambiguous-mfa.unit.test.mjs \
      quality/e2e/foundation-gap-packet.unit.test.mjs \
      quality/e2e/foundation-backup-guards.unit.test.mjs
    run_suite buyer-ordergroup-isolation node "$RUNNER" -- node --test \
      quality/e2e/commerce-same-person-two-org-order.unit.test.mjs
    run_suite coverage-inventory-guard node "$RUNNER" -- node --test \
      quality/ci/coverage-inventory.test.mjs
    cd "$ROOT/packages/api"
    run_suite closed-public-front-door node "$RUNNER" -- node --test \
      integration-tests/session-vertical/frontdoor.unit.test.mjs
    run_suite native-http-test-syntax node "$RUNNER" -- node --check \
      integration-tests/http/dogruadres-foundation.native.test.mjs
    run_suite ci-timing-and-chrome-cdp-coverage node "$RUNNER" -- bun test \
      integration-tests/helpers/__tests__/timing.test.ts \
      integration-tests/helpers/__tests__/chrome-cdp.test.ts \
      integration-tests/helpers/__tests__/wait-regression.test.ts \
      --coverage --coverage-reporter=lcov --coverage-dir=../../coverage/bun-api-helpers
    ;;
  api-typecheck)
    cd "$ROOT/packages/api"
    run_suite api-typescript-check node "$RUNNER" -- node --stack-size=4096 \
      ../../node_modules/typescript/bin/tsc --noEmit --incremental false -p tsconfig.json
    ;;
  *)
    echo "Unknown Foundation test suite: $FOUNDATION_SUITE" >&2
    exit 2
    ;;
esac

echo "Foundation test suite $FOUNDATION_SUITE failure_flag=$failed"
exit "$failed"
