# DogruAdres PR Gate GitHub App

This service invalidates a previously successful PR feedback gate whenever new review, comment, PR-state, or CI evidence arrives.

It is deliberately separate from GitHub Actions. It accepts signed GitHub webhooks, never checks out or executes PR code, and uses a narrowly scoped GitHub App installation token to create/update check runs on the exact current PR HEAD.

## Security contract

- One repository only: `DenizOner/DogruAdres`.
- One configured GitHub App installation only.
- HTTPS webhook endpoint; raw-body `X-Hub-Signature-256` HMAC-SHA256 verification is mandatory.
- `X-GitHub-Delivery` IDs are durably queued and deduplicated in an atomic, mode-0600 state file. For a single-PR event, the webhook endpoint acknowledges only after the exact-current-HEAD pending Check Run has been created and re-read. Multi-PR/CI events are acknowledged with 202 only after durable enqueue; the background worker processes fan-out. Processing failures retain the job and use bounded exponential retry. GitHub does not automatically redeliver failed webhook deliveries.
- The service re-reads the live PR before publishing a pending check and again afterwards. It does not trust a webhook's possibly stale head SHA.
- Each relevant event creates a new `in_progress` Check Run named `PR Feedback Gate — Live Freshness` on the exact current HEAD. A newer pending run supersedes an earlier success under the required-check context.
- Events for this App's own freshness check, the existing final preflight check, and the preflight workflow are ignored to prevent self-trigger loops.
- Before persistence, webhook payloads are projected to gate-relevant metadata only (repository, installation, event/action, PR number, commit SHA, check/workflow identity). Comment bodies, diff text, sender profiles, emails and unrelated repository/user fields are not retained.
- No PR source or artifact is executed by the service.
- Unknown repositories, installations, malformed IDs, invalid signatures, oversized payloads, corrupt delivery state, API failures, and unstable PR HEADs fail closed.
- The persistent delivery store is the durable work queue and dedupe ledger. Use a durable disk volume with backups and restrictive permissions. If the state file is lost, stop the service, restore it or re-run initial reconciliation for open PRs, and inspect pending deliveries before relying on it again.
- A separate App-JWT recovery worker polls GitHub App webhook failures every five minutes using the App-only `/app/hook/deliveries` API. It redelivers only transient 408/429/5xx/timeout failures from the exact repository + installation, and records permanent 4xx dispositions to avoid retry loops. GitHub's App webhook delivery history/recovery window is currently three days; the App's recovery ledger persists processed delivery IDs.

## GitHub App registration

Create a **new private GitHub App** owned by the repository owner. Do not reuse the ChatGPT Codex Connector installation or its credentials.

Suggested name: `DogruAdres PR Feedback Gate`.

Webhook:
- Active: yes.
- URL: the externally reachable HTTPS endpoint ending in `/webhooks/github`.
- Secret: generate a cryptographically random value of at least 32 bytes; store it only as `GITHUB_WEBHOOK_SECRET`.
- TLS: terminate with a trusted certificate. Do not expose the Node listener directly to the public network.

Repository permissions (minimum required by the current implementation):
- Checks: Read and write.
- Pull requests: Read-only.
- Issues: Read-only.
- Actions: Read-only.
- Commit statuses: Read-only.
- Metadata: read-only (GitHub requires this).

Subscribe to:
- Pull request
- Issue comment
- Pull request review
- Pull request review comment
- Pull request review thread
- Check run
- Check suite
- Workflow run
- Commit status

Install the App on **only** `DenizOner/DogruAdres`. Record:
- App ID
- Installation ID
- Private key (download once; protect it as a secret)
- Webhook secret
- Public webhook URL

The App ID is also the expected publisher integration ID for the freshness status context. Do not add that context to the active ruleset until the App has been installed, hosted, verified, and exercised against real PR events.

## Configuration

Required environment variables:

- `GITHUB_APP_ID`
- `GITHUB_APP_INSTALLATION_ID`
- `GITHUB_APP_PRIVATE_KEY` (PEM with newline escapes) **or** `GITHUB_APP_PRIVATE_KEY_PATH`
- `GITHUB_WEBHOOK_SECRET`
- `GITHUB_REPOSITORY=DenizOner/DogruAdres`

Optional:
- `PR_GATE_DEFAULT_BRANCH=main`
- `PR_GATE_STATE_FILE=/var/lib/dogruadres-pr-gate/deliveries.json`
- `PR_GATE_HOST=127.0.0.1`
- `PR_GATE_PORT=8787`
- `GITHUB_API_URL=https://api.github.com`

Never commit the private key, webhook secret, App token, installation token, or a filled environment file.

## Run locally

Requires Node 22.22.0 or later (the repository's root package specifies Node >=22.22.0).

```bash
GITHUB_APP_ID=... \
GITHUB_APP_INSTALLATION_ID=... \
GITHUB_APP_PRIVATE_KEY_PATH=/secure/path/app-private-key.pem \
GITHUB_WEBHOOK_SECRET=... \
GITHUB_REPOSITORY=DenizOner/DogruAdres \
node quality/pr-gate-app/server.mjs
```

Health probe: `GET /healthz`.

Webhook: `POST /webhooks/github` with GitHub's standard `X-GitHub-Event`, `X-GitHub-Delivery`, and `X-Hub-Signature-256` headers. After signature validation the request is atomically persisted. A single-PR event creates and verifies the pending check before HTTP 202. Multi-PR fan-out is acknowledged with 202 only after durable enqueue, then processed by the background worker. Jobs are retained and retried after transient API failures; the App must not rely on GitHub to redeliver failed deliveries automatically.

Initial installation reconciliation (run once after deployment and before requiring the App check):
```bash
node quality/pr-gate-app/reconcile.mjs
```

The service automatically runs this reconciliation on every startup before opening its webhook listener. It creates a pending freshness check for every currently open PR targeting main, so a long outage or expired webhook-delivery history does not leave old successes silently trusted. A service restart can therefore require final preflight to be rerun for all open PRs. The command remains available for an explicit owner-run reconciliation. Do not mark existing PRs successful merely because the App was installed.

## Host deployment

A production host and public TLS reverse-proxy route must be selected and approved before deployment. The repository currently contains no verified reverse-proxy route or dedicated service host configuration for this App. The example systemd unit in `deploy/dogruadres-pr-gate.service` is a template, not a deployed service.

Use a dedicated unprivileged OS account, a private state directory, a root-owned environment file, outbound-only GitHub API access, and an HTTPS reverse proxy. The Node listener should remain bound to loopback. Do not run the service as the application deploy user, do not share Oracle deployment SSH credentials, and do not expose the private key to GitHub Actions.

## Actions integration

The existing trusted owner-only `PR Feedback Preflight` workflow must be extended to:
1. Use the App's installation token to create a new pending freshness Check Run before final validation.
2. Run the existing read-only `review-gate.mjs check` against live GitHub state.
3. Re-read the PR and the App's latest freshness Check Run.
4. Complete its own freshness Check Run only if it remains the latest App-issued check for the same PR HEAD, the PR is still open against main, and the final gate passes. Otherwise complete it as failure or leave the newer pending run authoritative.
5. Never use Actions App ID 15368 to impersonate the new App.

The freshness check must be excluded from the CI evidence fingerprint to avoid self-reference, but `review-gate.mjs` must independently verify that the live ruleset requires this context from the configured App ID and that the latest exact-HEAD App check is pending/successful. A missing publisher, missing check, wrong App, wrong SHA, or failure must fail closed.

Required GitHub Actions secrets after App registration:
- `PR_GATE_APP_ID`
- `PR_GATE_APP_INSTALLATION_ID`
- `PR_GATE_APP_PRIVATE_KEY` (PEM value)

## Ruleset activation — deliberately not automatic

Current active ruleset: `25801749` (`DogruAdres main - PR and Foundation CI`).

After real deployment and event testing, add a required status check:
- Context: `PR Feedback Gate — Live Freshness`
- Expected source: the newly created DogruAdres PR Gate GitHub App (its exact numeric App ID).
- Branch: `refs/heads/main`.

Do not add the context while the service is unavailable, uninstalled, or untested. Ruleset write access is a separate owner/admin action and is not performed by this repository service.

## Required operational tests before activation

1. New issue comment -> latest exact-HEAD App check becomes in_progress immediately.
2. Review submission, dismissal, or edit -> pending check.
3. Inline review comment create/edit/delete and thread resolve/unresolve -> pending check.
4. Relevant non-App CI/check/status/workflow event -> pending check for every associated open PR on main.
5. App's own Check Run and preflight workflow events -> ignored (no loops).
6. Duplicate delivery ID -> idempotent, no extra check.
7. Invalid signature, wrong installation, wrong repository, oversized body -> rejected.
8. State-store write failure -> 503 before acknowledgement; App API outage after durable enqueue -> 202 plus worker retry; failed GitHub App webhook deliveries -> bounded JWT-based recovery within GitHub's retained delivery window.
9. HEAD moves during event processing -> re-read/retry; never write pending to an old HEAD only.
10. New event during final preflight -> newer pending run remains latest and prevents success.
11. Final preflight succeeds without a newer event -> latest freshness check completes success.
12. Freshness check missing/wrong App ID/wrong SHA/failure -> gate and merge blocked.
13. Restart after processing -> delivery dedupe and failed-delivery recovery ledger survive.
14. Failed-delivery recovery ignores another repository/installation, does not redeliver permanent 4xx, and redelivers only transient timeout/408/429/5xx failures.
15. Initial reconciliation -> each open PR on main has a pending check before the context is made required.

Also run actionlint/zizmor and the repository's independent read-only review + GAP process. GitHub webhook delivery is asynchronous; combine this App with a controlled merge policy/merge queue if a stronger final race barrier is required. Do not claim atomic event-to-merge exclusion until the merge path is independently enforced and tested.

## Current delivery boundary

This branch contains source and tests only. No GitHub App has been registered or installed, no webhook URL/secret/private key exists in the repository environment, no server has been deployed, no open-PR reconciliation has run against GitHub, and the active ruleset has not been changed.
