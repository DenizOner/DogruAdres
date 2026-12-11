# Technical Debt and Risk Management Standard

**Philosophy: ZERO UNMANAGED DEBT — sıfır kontrolsüz teknik borç.** The goal is not zero debt. Unowned, unjustified, impact-unknown or never-re-evaluated debt must be zero. Every open item lives in its existing canonical record (GitHub Issue, security advisory or canonical risk record); this standard creates no parallel spreadsheet, JSON inventory, database or second tracking system.

## 1. Debt types

- Architecture and maintainability debt
- Reliability and operations debt
- Test and quality debt
- Performance debt
- Dependency and supply-chain debt
- Security debt

Real product requests and new features are product backlog, not technical debt. Verified bugs, vulnerabilities and operational risks stay in their canonical records; do not duplicate them here.

## 2. Two independent classifications

### Risk level (actual impact)

`CRITICAL` | `HIGH` | `MODERATE` | `LOW` — determined by real impact, production reachability, exploitation preconditions, blast radius, affected data and mitigating controls. CVSS alone never decides. Development/test dependencies are not automatically risk-free.

### Management state

`NEW` | `TRIAGE` | `REMEDIATION_REQUIRED` | `SCHEDULED` | `WAITING_UPSTREAM` | `ACCEPTED_RISK` | `RESOLVED` | `REOPENED`

The following are **not** management states; keep them as separate technical-evaluation, remediation-availability or evidence fields: `NOT_REACHABLE`, `FALSE_POSITIVE`, `NO_FIX_AVAILABLE`, `UNVERIFIED`. For example `NO_FIX_AVAILABLE` does not reduce a HIGH risk. `NOT_REACHABLE` and `FALSE_POSITIVE` require concrete technical evidence; absence of a direct import alone proves nothing.

## 3. Record model

Each canonical record should carry, as far as applicable: canonical record identity; source and affected component/package/version/path; production/development/test/build/CI scope; risk level with short technical rationale; reachability/exploitability evidence; real business impact; existing mitigating controls; accountable owner; management state; remediation availability; target fix or re-evaluation date; closure criteria and verification evidence. Existing canonical records (for example the dependency-risk Issue) are updated in place when their own task scope requires it; this standard never copies them.

## 4. Risk acceptance

Agents cannot accept risk. Risk acceptance is valid only by explicit Product Owner decision containing: affected risk, technical rationale, business impact, mitigating measures, owner, acceptance date, expiry date and re-evaluation condition. Default validity is at most 90 days; expired acceptance is invalid and returns the item to active management. CRITICAL/HIGH production risks are never normal backlog items; an exception requires an explicit Product Owner decision and strong compensating controls.

## 5. Re-evaluation cadence (maximum intervals)

| Risk | Re-evaluate no later than |
|---|---|
| CRITICAL | Immediately and continuously |
| HIGH | 7 days |
| MODERATE | 30 days |
| LOW / WAITING_UPSTREAM | 90 days |

Real risk requiring faster action shortens these intervals.

## 6. CI and security principles

New preventable CRITICAL/HIGH findings must be blocked. Existing security protections are preserved. Accepted risk, scanner ignores or baselines must never hide findings; security controls are never disabled by this standard. A development-only classification requires technical proof. Expired risk acceptance returns the record to re-evaluation. Historical debt volume is never presented as zero. Automation that would bind this standard tighter into CI is reported as separate follow-up work; this standard alone changes no CI or application code.

## 7. Success measures

- Unowned technical debt: 0
- Unjustified CRITICAL/HIGH production risk: 0
- Evidence-free risk acceptance: 0
- Expired risk acceptance: 0
- New preventable CRITICAL/HIGH findings: 0
- Open debt without owner or next re-evaluation date: 0

Justified low-risk debt remaining open does not fail these measures.
