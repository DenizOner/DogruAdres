# DogruAdres PR Gate GitHub App

This service invalidates a previously successful PR feedback gate whenever new review, comment, PR-state, or CI evidence arrives.

It is deliberately separate from GitHub Actions. It accepts signed GitHub webhooks, never checks out or executes PR code, and uses a narrowly scoped GitHub App installation token to publish the fixed `PR Feedback Gate — Live Freshness` Commit Status on the exact current PR HEAD.

## Security contract

- One repository only: `DenizOner/DogruAdres`.
- One configured GitHub App installation only.
- HTTPS webhook endpoint; raw-body `X-Hub-Signature-256` HMAC-SHA256 verification is mandatory.
- `X-GitHub-Delivery` IDs are durably queued and deduplicated in an atomic, mode-0600 state file. For a single-PR event, the webhook endpoint acknowledges only after the exact-current-HEAD pending Check Run has been created and re-read. Multi-PR/CI events are acknowledged with 202 only after durable enqueue; the background worker processes fan-out. Processing failures retain the job and use bounded exponential retry. GitHub does not automatically redeliver failed webhook deliveries.
- The service re-reads the live PR before publishing a pending status and again afterwards. It does not trust a webhook's possibly stale head SHA.
- Each relevant event publishes `pending` to the single fixed Commit Status context `PR Feedback Gate — Live Freshness` on the exact current HEAD. GitHub's latest status for that SHA/context is the combined-status result; a newer pending status therefore replaces an earlier success for the same context.
- Events for this App's own freshness status (verified by exact bot identity), the existing final preflight check (verified by Actions App ID 15368), and unrelated workflow runs are handled without self-trigger loops.
- Before persistence, webhook payloads are projected to gate-relevant metadata only (repository, installation, event/action, PR number, commit SHA, check/workflow identity). Comment bodies, diff text, sender profiles, emails and unrelated repository/user fields are not retained.
- No PR source or artifact is executed by the service.
- Unknown repositories, installations, malformed IDs, invalid signatures, oversized payloads, corrupt delivery state, API failures, and unstable PR HEADs fail closed.
- The persistent delivery store is the durable work queue and dedupe ledger. Use a durable disk volume with backups and restrictive permissions. If the state file is lost, stop the service, restore it or re-run initial reconciliation for open PRs, and inspect pending deliveries before relying on it again.
- A separate App-JWT recovery worker polls GitHub App webhook failures every five minutes using the App-only `/app/hook/deliveries` API. It redelivers only transient 408/429/5xx/timeout failures from the exact repository + installation. GitHub creates a distinct numeric delivery ID for each redelivery while retaining the original `guid`; the recovery ledger persists that GUID, original timestamp, attempt count and last requested delivery ID, then scans unfiltered success + failure delivery outcomes by GUID. HTTP 202 only means the redelivery request was accepted: the original delivery is marked handled only after a newer `redelivery=true` entry with the same GUID and repository/installation binding has a successful 200–399 status. Failed transient attempts are retried with a bounded budget; permanent failures and exhausted recovery windows require owner action. GitHub's App webhook delivery history/recovery window is currently three days.

## GitHub App registration

Create a **new private GitHub App** owned by the repository owner. Do not reuse the ChatGPT Codex Connector installation or its credentials.

Suggested name: `DogruAdres PR Feedback Gate`.

Webhook:
- Active: yes.
- URL: the externally reachable HTTPS endpoint ending in `/webhooks/github`.
- Secret: generate a cryptographically random value of at least 32 bytes; store it only as `GITHUB_WEBHOOK_SECRET`.
- TLS: terminate with a trusted certificate. Do not expose the Node listener directly to the public network.

Repository permissions (minimum required by the current implementation):
- Checks: Read-only (for subscribed check events; the App does not publish Check Runs).
- Pull requests: Read-only.
- Issues: Read-only.
- Actions: Read-only.
- Commit statuses: Read and write (to publish the pending/success/error freshness context).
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

The service runs initial reconciliation before opening its webhook listener only when the persistent bootstrap marker is missing or belongs to a different repository/installation. Normal service restarts preserve already-published statuses and do not reset every open PR to pending. Set `PR_GATE_FORCE_RECONCILIATION=true` only for an explicit owner-approved repair/recovery. If the state ledger is lost or webhook history is outside GitHub's retained recovery window, stop and restore the ledger or explicitly force reconciliation; inspect the effects before requiring the context. Do not mark existing PRs successful merely because the App was installed.

## Host deployment

A production host and public TLS reverse-proxy route must be selected and approved before deployment. The repository currently contains no verified reverse-proxy route or dedicated service host configuration for this App. The example systemd unit in `deploy/dogruadres-pr-gate.service` is a template, not a deployed service.

Use a dedicated unprivileged OS account, a private state directory, a root-owned environment file, outbound-only GitHub API access, and an HTTPS reverse proxy. The Node listener should remain bound to loopback. Do not run the service as the application deploy user, do not share Oracle deployment SSH credentials, and do not expose the private key to GitHub Actions.

For file access, keep `/etc/dogruadres-pr-gate.env` owned by `root:root` with mode `0600` (systemd reads `EnvironmentFile` before dropping privileges). The separate App private-key file must be readable by the service account but by no other untrusted user: for the example unit, use `/etc/dogruadres-pr-gate` owned by `root:dogruadres-pr-gate` mode `0750`, and `app-private-key.pem` owned by `root:dogruadres-pr-gate` mode `0640`. Do not make the key world/group-readable outside this dedicated service group, and do not set the key to `root:root 0600` unless you switch to systemd `LoadCredential=` and point `GITHUB_APP_PRIVATE_KEY_PATH` at the credential file.

## Actions integration

The trusted owner-only `PR Feedback Preflight` workflow is integrated with the App's asynchronous freshness transition:

1. It remains an owner-only `workflow_dispatch` running trusted gate code from protected `main`; no PR code is checked out or executed.
2. On `workflow_run in_progress` for any preparatory or final stage (`pre-review`, `pre-ready`, `pre-ci`, `check`), the App validates the workflow path, owner actor and triggering actor, parses the exact PR/HEAD/base/feedback identity from the run title, increments the PR generation, and publishes a pending Commit Status whose description includes that workflow run ID and attempt.
3. Before `review-gate.mjs check` executes, `wait-for-freshness-status.mjs` reads the live main rulesets. If the freshness context is not yet required, it safely no-ops. If required, it verifies the exact App integration ID, configured App slug, current PR HEAD/base/state, and waits for the exact current workflow run's App-issued pending status.
4. The read-only gate receives `PR_GATE_APP_ID` and `PR_GATE_APP_SLUG`. It excludes the derived freshness status from `ciEvidenceFingerprint` to avoid self-reference, but independently requires the live ruleset's expected App publisher and a pending status from `<app-slug>[bot]` on the exact HEAD.
5. On `workflow_run in_progress`, after publishing pending, the App captures a canonical SHA-256 source fingerprint from live GitHub data: PR identity/body prefix plus the SHA-256 digest of the learning-checkpoint slot (checkpoint content itself is not stored), issue comments, inline review comments, submitted reviews, latest opinionated reviews, review-thread resolution state, relevant timeline transitions, issue/review-command reactions, and current main/base divergence. The fingerprint is persisted in the v5 delivery ledger with the exact workflow run ID/attempt and PR generation.
6. On `workflow_run completed`, the App re-reads the workflow, PR, generation, latest App status, durable webhook queue and the same live feedback source snapshot. Successful preparatory stages complete their run record but deliberately leave freshness `pending`; only the final `check` stage may publish `success`, and only if the start/end source fingerprints match, that exact preflight succeeded, the PR is still open on `main` with the same HEAD/base, no newer event advanced the generation, no relevant webhook is still queued, and the latest status is this App's pending status. Any feedback change or missing source snapshot keeps the status pending and requires a fresh owner preflight. A failed stage becomes `error`.
7. The v5 delivery ledger stores source fingerprints. A v4 store can be read and upgraded, but pre-v5 in-progress run records that lack a source snapshot are discarded; their already-pending freshness status is not promoted to success and must be reassessed with a new run.
8. Out-of-order workflow events are reconciled against the live workflow-run API; a delayed `in_progress` delivery without a persisted source snapshot cannot finalize and requires a fresh run.
9. Actions App ID 15368 identifies only the existing trusted final-preflight Check Run event; it never publishes or impersonates the new App's status.

The preflight waiter reads repository rulesets through the workflow's `GITHUB_TOKEN`. GitHub's repository-ruleset read endpoints accept the implicit `Metadata: read` permission; no unsupported `administration` workflow-token permission or App private key is required for this read-only lookup. If the App context is not required yet, the App secrets are not required and the workflow no-ops safely.

Required GitHub Actions secrets after App registration:
- `PR_GATE_APP_ID`
- `PR_GATE_APP_SLUG`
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

1. New issue comment -> latest exact-HEAD App Commit Status becomes pending immediately.
2. Review submission, dismissal, or edit -> pending check.
3. Inline review comment create/edit/delete and thread resolve/unresolve -> pending check.
4. Relevant non-App CI/check/status/workflow event -> pending check for every associated open PR on main.
5. App's own Commit Status event (verified by bot identity), trusted final-preflight Check Run (Actions App ID 15368), and unrelated workflow runs -> ignored or reconciled without self-trigger loops.
6. Duplicate delivery ID -> idempotent, no extra check.
7. Invalid signature, wrong installation, wrong repository, oversized body -> rejected.
8. State-store write failure -> 503 before acknowledgement; App API outage after durable enqueue -> 202 plus worker retry; failed GitHub App webhook deliveries -> bounded JWT-based recovery within GitHub's retained delivery window.
9. HEAD moves during event processing -> re-read/retry; never write pending to an old HEAD only.
10. New event during any preflight stage -> App generation advances and newer pending Commit Status remains latest; an earlier run cannot publish success.
11. Successful `pre-review`, `pre-ready` or `pre-ci` stage -> freshness remains pending; only final `check` can publish success.
12. A relevant webhook already durable in the worker queue blocks final success even before the worker processes it.
11. Final preflight succeeds without a newer event -> latest freshness Commit Status becomes success.
13. Freshness status missing/wrong App bot/wrong SHA/failure -> gate and merge blocked.
14. A new comment, review, thread resolution or reaction added after preflight start but before the webhook is delivered -> end-of-preflight source fingerprint differs; App does not publish success.
15. v4 ledger upgrade drops any old preflight run without a source fingerprint; it cannot be finalized.
13. Restart after processing -> delivery dedupe and failed-delivery recovery ledger survive.
14. Failed-delivery recovery ignores another repository/installation, does not redeliver permanent 4xx, and redelivers only transient timeout/408/429/5xx failures.
15. Initial reconciliation -> each open PR on main has a pending check before the context is made required.

Also run actionlint/zizmor and the repository's independent read-only review + GAP process. GitHub webhook delivery is asynchronous. The current repository is public and owned by a personal user account, so it is not eligible for GitHub Merge Queue under the documented availability (public organization repositories, or private organization repositories on GitHub Enterprise Cloud): https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue. For a stronger final race barrier on this repository, the viable future path is a separately owner-approved controlled merge orchestrator plus ruleset restrictions that prevent direct main updates. Do not claim atomic event-to-merge exclusion until that merge path is independently enforced and tested. If repository ownership/visibility later changes to an eligible organization configuration, merge_group integration can be reconsidered as a separate design.

## Current delivery boundary

This branch contains source and tests only. No GitHub App has been registered or installed, no webhook URL/secret/private key exists in the repository environment, no server has been deployed, no open-PR reconciliation has run against GitHub, and the active ruleset has not been changed.
