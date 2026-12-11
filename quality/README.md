# DoğruAdres GitHub-First Quality, Architecture & Security Tooling

This directory and its companion workflows under `.github/workflows/` implement the approved GitHub-first quality automation (Refs #716, #722–#729) under the zero-cost policy (`GÜV-ÜCRETSİZ-001`, Discussion #571) and minimal local resource usage (#229).

## Execution Classes

- **Class A (Fast PR check):** `Gitleaks` OSS CLI PR-diff secret scan (`ci-workflow-and-secret-hygiene.yml`).
- **Class B (Change-scoped PR checks):**
  - `actionlint` + `zizmor` on `.github/workflows/**` changes (`ci-workflow-and-secret-hygiene.yml`).
  - `dependency-cruiser`, `ast-grep`, `jscpd` on source/config changes (`architecture-and-code-quality.yml`).
  - `OSV-Scanner` on `bun.lock` / `package.json` changes and `Semgrep CE` (OSS local rules only) on source changes (`security-deep-audit.yml`).
- **Class C (Risk-based deep checks):** `StrykerJS` mutation testing on critical `dogruadres-access` and `dogruadres-vehicle` modules (`mutation-and-load-testing.yml`).
- **Class D (Periodic weekly):** Full-history `Gitleaks`, full `actionlint`/`zizmor`, `Knip` unused inventory, `OSV-Scanner`, `Semgrep CE`, `OWASP ZAP` ephemeral baseline, `StrykerJS`, and `k6 OSS` ephemeral load smoke.
- **Class E (On-demand):** `workflow_dispatch` on all four workflows.

## CI Impact Planner (`CI-IMPACT-PLAN-v1`)

`quality/ci/ci-impact-plan.mjs` is the single deterministic decision source for required-check
selection on PRs. It runs from the trusted PR-base checkout in the Foundation workflow and emits
per-required-check decisions: `RUN`, `REUSED` (verified previous real run with matching input
fingerprint for the exact SHA), `NOT_APPLICABLE` (proven no impact), or `FULL_FALLBACK` (any
uncertainty runs everything). `quality/ci/docs-only-classifier.mjs` is a thin legacy wrapper
delegating to the planner; it remains only as a bootstrap fallback for bases predating the planner.
Required status-check context names are unchanged; jobs are skipped only at job level. The four
GitHub default CodeQL checks always run. `closure-20x` stays manual-only (`workflow_dispatch`).
Previous-proof reuse is accepted only via proof records (`--proofs=<file>` or
`CI_IMPACT_PROOFS_JSON`) that pass strict pure-shape checks (mandatory repository/PR, matching
relevant-input fingerprint, exact blob map, workflow/toolchain fingerprints, unexpired within a
7-day TTL) AND are verified read-only against a real completed successful Foundation Actions run
(run id, attempt, conclusion, head SHA) in the GitHub layer; absence or non-verification of proof
always means `RUN`.

## 13-Tool Decisions

| Tool | Verdict | Environment | Notes |
|---|---|---|---|
| `actionlint` | ENTEGRE EDİLECEK | GitHub runner | Workflow syntax/expression validation (`v1.7.12`, SHA256-verified) |
| `zizmor` | ENTEGRE EDİLECEK | GitHub runner | Workflow security & SHA-pinning audit (`v1.33.1`, SHA256-verified) |
| `Gitleaks` | ENTEGRE EDİLECEK | GitHub runner | OSS CLI only (`v8.30.1`, `--redact`, no paid Action) |
| `dependency-cruiser` | ENTEGRE EDİLECEK | GitHub runner | ADR-0005/0006/0007 module/layer boundaries |
| `ast-grep` | ENTEGRE EDİLECEK | GitHub runner | Fast structural rules (`0.51.3`, positive/negative tests) |
| `jscpd` | ENTEGRE EDİLECEK | GitHub runner | Duplication threshold monitoring |
| `Knip` | ENTEGRE EDİLECEK | GitHub runner | Periodic/dispatch unused inventory; never auto-deletes |
| `Stryker` | ENTEGRE EDİLECEK | GitHub runner | Critical Jest unit-only mutation testing |
| `OSV-Scanner` | ENTEGRE EDİLECEK | GitHub runner | `bun.lock` CVE audit (`v2.7.1`, SHA256-verified) |
| `Semgrep CE` | KISMEN ENTEGRE EDİLECEK | GitHub runner | OSS-only local rules (`SEMGREP_SEND_METRICS=off`, no cloud) |
| `OWASP ZAP` | ENTEGRE EDİLECEK | GitHub runner | Ephemeral isolated loopback target only (`schedule`/`dispatch`) |
| `k6 OSS` | ENTEGRE EDİLECEK | GitHub runner | Ephemeral isolated loopback load test (`v2.4.0`, `schedule`/`dispatch`) |
| `Serena` | MEVCUT ARAÇLA KARŞILANIYOR | Not installed | Native IDE/agent + `tsc` symbol navigation sufficient without local RAM/CPU overhead |
