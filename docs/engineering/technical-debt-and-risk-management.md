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

`NEW` | `TRIAGE` | `REMEDIATION_REQUIRED` | `SCHEDULED` | `WAITING_UPSTREAM` | `RISK_ACCEPTANCE_PENDING` | `ACCEPTED_RISK` | `RESOLVED` | `REOPENED`

The following are **not** management states; keep them as separate technical-evaluation, remediation-availability or evidence fields: `NOT_REACHABLE`, `FALSE_POSITIVE`, `NO_FIX_AVAILABLE`, `ACCEPTANCE_REQUIRED`, `UNVERIFIED`. For example `NO_FIX_AVAILABLE` does not reduce a HIGH risk. `NOT_REACHABLE` and `FALSE_POSITIVE` require concrete technical evidence; absence of a direct import alone proves nothing.

- `ACCEPTANCE_REQUIRED` is an agent assessment that a risk decision is needed. It is **never** an accepted risk and carries no acceptance validity.
- `RISK_ACCEPTANCE_PENDING` is used while that assessment awaits an explicit Product Owner decision, or while the question of whether to accept a risk is otherwise unresolved. The item stays in active management; no expiry or acceptance attaches.
- `ACCEPTED_RISK` is used **only** when a valid, explicit Product Owner acceptance decision exists per §4. Without that decision the state must not be set; no agent inference, silence or elapsed time creates acceptance.

## 3. Record model (mandatory fields)

Every OPEN technical-debt or security-risk record MUST carry each field below in its canonical record:

- canonical record identity;
- source;
- affected component/package/file/version;
- technical-debt category;
- production / development / test / build / CI scope;
- risk level with short technical rationale;
- real impact and reachability/exploitability evidence;
- existing mitigating controls;
- accountable owner;
- management state (§2) and remediation availability (`FIX_AVAILABLE` | `NO_FIX_AVAILABLE` | `WAITING_UPSTREAM` | `NOT_APPLICABLE`);
- last verification date;
- exact next re-evaluation date (ISO date; no relative phrase such as "quarterly" alone);
- target resolution date, or a reasoned `WAITING_UPSTREAM` state with the upstream condition that would unblock it;
- closure criteria;
- closure verification evidence (required before any `RESOLVED` transition).

`NOT_APPLICABLE` may be recorded for a field only with an explicit reason tied to the item's nature. An unexplained empty field is non-compliant and must be completed at the next record update; it never defaults to acceptable. Development/test/build/CI scope items carry the same fields — scope alone never waives completeness, and CI credential, build-script, artifact and token exposure must be assessed in the reachable-impact evidence.

Existing canonical records (for example the dependency-risk Issue) are updated in place when their own task scope requires it; this standard never copies them.

## 4. Risk acceptance

Agents cannot accept risk. Risk acceptance is valid only by explicit Product Owner decision containing: affected risk, technical rationale, business impact, mitigating measures, owner, acceptance date, expiry date and re-evaluation condition. Default validity is at most 90 days; expired acceptance is invalid and returns the item to active management. CRITICAL/HIGH production risks are never normal backlog items; an exception requires an explicit Product Owner decision and strong compensating controls.

Every open CRITICAL/HIGH production finding MUST be in exactly one of: active remediation (`REMEDIATION_REQUIRED`/`SCHEDULED`), `RISK_ACCEPTANCE_PENDING` awaiting a Product Owner decision, or `ACCEPTED_RISK` under a valid §4 decision. It must never sit as unscheduled backlog, and `ACCEPTANCE_REQUIRED` (the agent-side assessment field, §2) must never be read as permission to leave it there without a pending-decision state and owner.

## 5. Re-evaluation cadence (maximum intervals)

| Risk | Re-evaluate no later than |
|---|---|
| CRITICAL | Immediately and continuously |
| HIGH | 7 days |
| MODERATE | 30 days |
| LOW / WAITING_UPSTREAM | 90 days |

Real risk requiring faster action shortens these intervals.

## 6. CI and security principles

New preventable CRITICAL/HIGH findings must be blocked. Existing security protections are preserved. Accepted risk, scanner ignores or baselines must never hide findings; security controls are never disabled by this standard. A development-only classification requires technical proof. Expired risk acceptance returns the record to re-evaluation. Open debt volume is reported from current canonical records with owner, risk level and next re-evaluation date; no aggregate count substitutes for record-level state. Automation that would bind this standard tighter into CI is reported as separate follow-up work; this standard alone changes no CI or application code.

## 7. Success measures

- Unowned technical debt: 0
- Unjustified CRITICAL/HIGH production risk: 0
- Evidence-free or expired risk acceptance: 0
- New preventable CRITICAL/HIGH findings: 0
- Open debt without owner or next re-evaluation date: 0
- Open records with an unexplained empty mandatory field (§3): 0

Justified low-risk debt remaining open does not fail these measures.
