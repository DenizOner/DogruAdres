# PR Kalite Orkestrasyonu — Uygulama ve Devir Rehberi

## 1. Amaç ve kapsam

Bu belge PR #955 ile eklenen kalite orkestrasyonunun tek operasyonel devir kaynağıdır. Yeni bir coder, Task Lead veya bağımsız denetçi, bu sohbetin geçmişine erişmeden depodaki kaynakları ve canlı GitHub kayıtlarını okuyarak çalışmaya devam edebilmelidir.

Orkestratör; kanıt toplama durumunu, görev sırasını, raporların doğrulanmasını ve PR durumunu yönetir. **Kod yazmaz, bağımsız denetim yapmaz, agent API çağırmaz, PR merge etmez ve deployment yapmaz.** İlk Review görev yorumunda, depo Codex Code Review ile bağlıysa aynı HEAD için yalnızca bir kez `@codex review` komutu bulunur; Codex'in standart özeti özel rapor yerine geçmez. Bağımsız denetim, kodu yazandan ayrı bir ChatGPT oturumu, kullanıcı tarafından çalıştırılan yerel/browser agent veya bağımsız insan tarafından gerçekleştirilir.

**Ücretli veya harici bir sağlayıcı zorunlu değildir.** Codex, Copilot, Codecov ve benzerleri yalnızca isteğe bağlı yardımcı kaynaklardır. Kota, bağlantı, abonelik, sağlayıcı arızası veya servis kesintisi kalite kapısını bloke edemez. Buna karşılık kaynak kodun kendi testleri, gerekli güvenlik kontrolleri, ilgili PostgreSQL/browser kabul testleri ve gerçek GitHub branch-ruleset kontrolleri zorunlu kalır. Sağlayıcı yorum bırakmışsa o gerçek yorum/inceleme girdisi yine değerlendirilir; sağlayıcının kendisi zorunlu değildir.

Bu PR'nin hedefi bağımsız denetim aşamasına kadar güvenilir biçimde ilerlemek ve sonra ayrı denetçiye teslim etmektir. Coder bu PR için kendi kendine REVIEW/GAP PASS üretmez, kendisini denetçi olarak göstermez ve merge yapmaz.

## 2. Depo, PR ve yetki kaynakları

- Repository: `DenizOner/DogruAdres`
- PR: [#955](https://github.com/DenizOner/DogruAdres/pull/955)
- Branch: `quality/feedback-and-audit-gates-v2`
- Base: `main`
- Ayrı politika bağımlılığı: [PR #956 — root AGENTS.md](https://github.com/DenizOner/DogruAdres/pull/956). #955, root AGENTS.md dosyasını değiştirmez. İki PR'nin kaynak kapsamları ve bağımsız incelemeleri ayrı kalır.
- Geçerli depo güvenliği ve merge normu: [Issue #208](https://github.com/DenizOner/DogruAdres/issues/208)
- Güncel koordinasyon/otorite indeksi: [Issue #216](https://github.com/DenizOner/DogruAdres/issues/216)

Her yeni oturumda PR, branch ve main'in güncel SHA'larını GitHub'dan yeniden oku. PR HEAD, base SHA, main SHA, diff, CI, tüm comments/reviews ve review thread listesini canlı olarak doğrula. Bu belgede veya eski raporlarda görülen SHA'lar güncel kabul edilmez. HEAD/base/feedback değiştiyse eski rapor ve görev anahtarları otomatik olarak taşınmaz.

## 3. Sorumluluklar

**Coder / Task Lead:** Kaynak ve test düzeltmeleri; her geri bildirimi değerlendirme; CI ve güvenlik kanıtını doğrulama; öğrenme kaydının doğruluğu; inceleme talebinin doğru SHA'ya bağlanması. Kod yazarı, aynı değişiklik için bağımsız denetçi olamaz.

**Bağımsız PR Reviewer:** `.agents/skills/independent-pr-review/SKILL.md` talimatıyla salt-okunur, ham diff ve tam kaynak incelemesi; değişen dosyalarla ilgili değişmemiş consumer/test/workflow kaynakları; güvenlik ve yetki sınırları; test kanıtları. Sonuç `REVIEW-PROVENANCE-v3` biçiminde yeni PR conversation comment olarak yayımlanır.

**Bağımsız GAP Auditor:** `.agents/skills/task-completion-audit/SKILL.md` talimatıyla kapsam/requirement/criterion/acceptance kanıtının bağımsız doğrulaması. Sonuç `TASK-GAP-AUDIT-v4` biçiminde yeni PR conversation comment olarak yayımlanır.

**Orkestratör:** Canlı GitHub verisini tekrar okur, rapor şemasını ve fingerprint/request/receipt ilişkisini doğrular, öğrenme checkpoint'ini yazar, tek durum yorumunu günceller ve bir sonraki aşama için bir kez görev yorumu yayımlar. Denetim yapmaz veya merge etmez.

## 4. Kalite aşamaları ve durum makinesi

Güvenilir workflow: `.github/workflows/pr-quality-orchestrator.yml`  
Saf durum politikası: `quality/automation/pr-quality-orchestrator.mjs`  
GitHub API adaptörü: `quality/automation/run-pr-quality-orchestrator.mjs`

Normal sıra:

1. **Kaynak hazırlığı ve exact-HEAD CI.** Başarısız, iptal edilmiş, bekleyen, bilinmeyen, publisher uyuşmazlığı olan veya eksik native CI/security/acceptance kanıtı ilerlemeyi durdurur. Draft olmak kendi başına engel değildir; ilk Review, CI ve kaynak ön koşulları tamamlanınca istenir.
2. **Independent PR Review.** Tam PR/HEAD/base/feedback kimliği için bir görev yorumu oluşturulur. Denetçi v3 skill'i uygular ve `REVIEW-PROVENANCE-v3` raporunu yeni bir conversation comment olarak yayımlar. Raporda görev yorumundan alınan `request_key`, `feedbackVersion`, tüm `feedback_dispositions`, kararlı `finding_registry`, kaynak/test kanıtı ve `learning_record` bulunur.
3. **Learning checkpoint.** Geçerli Review PASS'ten sonra orkestratör raporun doğrulanmış learning kaydını PR body içindeki tek öğrenme slotuna yazar. Kayıt, tam Review receipt sürümlerine bağlanır. Review receipt eklenirse/düzenlenirse önceki analiz geçersizdir ve yeniden analiz gerekir.
4. **Independent GAP Audit.** Orkestratör exact learning checkpoint, feedback ve settled CI fingerprint için tek GAP görev yorumu yayımlar. Denetçi v4 skill'ini uygulayıp tüm uygulanabilir gereksinim ve kabul kanıtını doğrular; `TASK-GAP-AUDIT-v4` raporunu yeni bir PR conversation comment olarak gönderir.
5. **Son hazırlık.** Geçerli current Review PASS + learning checkpoint + current GAP PASS + settled native CI + eksiksiz feedback disposition şarttır. Ancak bu noktada PR draft'tan Ready'ye alınabilir. Bu PR coder görevi bu aşamada durur; coder Ready/merge işlemini bağımsız raporların yerine yapamaz.

Tek bir kalıcı kalite durum yorumu yerinde güncellenir. Durum yorumunda current HEAD/base, CI → Review → Learning → GAP → readiness çizgisi, blocker listesi ve sıradaki aktör yer alır. Bu yorum yalnız görünüm/koordinasyon kaydıdır; bağımsız rapor veya CI kanıtı değildir.

## 5. İlk PR için bootstrap istisnası

`pull_request_target` workflow'u GitHub tarafından güvenilir biçimde çalıştırılabilmek için protected default branch üzerinde bulunmalıdır. Bu nedenle PR #955, kendi eklediği orkestratörü kendi üzerinde merge öncesi kullanamaz. Bu yalnız ilk dağıtım PR'si için geçici bootstrap kuralıdır; sonraki PR'larda otomatik orkestrasyon çalışır.

PR #955 için:

1. Main'de mevcut olan `PR Feedback Preflight` workflow'unu repository owner olarak korunan `main` üzerinden kullan. Önce `snapshot` ile exact PR snapshot/feedback inventory al; sonra ilgili aşamaya uygun `pre-review` değerlendirmesini ve mevcut required CI/security kontrolünü doğrula. Workflow, `github.workflow_sha` ile trusted main kodunu checkout eder ve PR-head kodunu çalıştırmaz.
2. Görev yorumu ancak canlı exact HEAD/base/feedback kimliği hâlâ değişmediyse, source readiness hatası yoksa ve native CI settle olduysa yayımlanır.
3. Aşağıdaki bootstrap komutu branch'in güncel kaynak kodunu kullanan yerel checkout'ta, Node 24 ve yetkili `gh` oturumuyla çalıştırılır. Bu komut sadece exact Review task comment yayımlar; kodu, raporu veya gate durumunu değiştirmez. Zaten aynı kimliğe ait görev varsa ikinci görev oluşturmaz.

```bash
node --input-type=module <<'NODE'
import {
  REPO, client, createGhRunner, buildQualityRequestComment,
  qualityRequestKey, parseQualityRequestComment, evaluate, ciSettled
} from './quality/automation/review-gate.mjs'

const pr = 955
const gh = createGhRunner()
const gates = client(gh)
const s = gates.load(pr, { includeCi: true })

// Draft-only PR-READY-04 is operational; other source blockers remain blockers.
const blockers = evaluate(s, {
  requireReview: false,
  requireLearning: false,
  requireGap: false
}).failures.filter(id => id !== 'PR-READY-04')

if (blockers.length) throw new Error('Review handoff blocked: ' + blockers.join(', '))
if (!ciSettled(s.ci)) throw new Error('Review handoff blocked: exact-HEAD native CI is not settled')

const requestKey = qualityRequestKey(s, 'review')
const existing = s.comments
  .map(parseQualityRequestComment)
  .find(x => x?.stage === 'review' && x.pr === pr && x.head === s.head &&
    x.base === s.base && x.requestKey === requestKey)

if (existing) {
  process.stdout.write(JSON.stringify({ result: 'EXISTS', requestKey, head: s.head, base: s.base }) + '\n')
} else {
  const body = buildQualityRequestComment(s, 'review')
  const created = gh(
    ['api', `repos/${REPO}/issues/${pr}/comments`, '--method', 'POST', '--input', '-'],
    JSON.stringify({ body })
  )
  process.stdout.write(JSON.stringify({
    result: 'PUBLISHED',
    commentUrl: created.html_url,
    commentId: created.id,
    requestKey,
    head: s.head,
    base: s.base
  }) + '\n')
}
NODE
```

The comment produced by `buildQualityRequestComment` contains the exact schema, request key, feedback version and complete item inventory. Do not handwrite or invent a request key. After the independent reviewer posts the v3 report, the current branch's gate can validate it. The orchestrator itself becomes active for subsequent PRs only after #955 reaches protected main.

## 6. Trigger, security boundary and idempotency

- Trigger sources: PR open/synchronize/reopen/ready/edit/close, trusted issue comments, PR reviews/review comments and recognized exact-HEAD check-run completions.
- The workflow source must always be `pr-quality-orchestrator.yml@refs/heads/main` and the checked-out `github.workflow_sha` must match. PR lifecycle, issue-comment and check-run events run with `GITHUB_REF=refs/heads/main`. Native PR review/review-comment events use `refs/pull/<number>/merge`; they are accepted only when that ref matches the event PR number and the PR base is `main`. All other event/ref combinations are rejected by the pure trust policy before any mutation.
- Same-PR events are serialized and `cancel-in-progress: false`; duplicate events cannot silently cancel a completed transition.
- One task request per exact stage identity. Review key binds PR, HEAD, base, feedbackVersion and review fingerprint. GAP key additionally binds learning checkpoint and settled-CI fingerprint.
- Duplicate webhook delivery, status edits and own task/status comments cannot create repeated tasks.
- The first Review task comment for an exact HEAD may summon connected Codex Code Review once with `@codex review`. If later feedback changes the request without changing HEAD, Codex is not summoned again; a separate local/browser reviewer can consume the refreshed task.
- Exact Codex App issue/review events wake the orchestrator. Only a schema-bound `REVIEW-PROVENANCE-v3` or `TASK-GAP-AUDIT-v4` receipt advances a stage; normal Codex summaries and inline findings refresh feedback and remain subject to independent assessment.
- If no separate reviewer/agent is available, status WAITING olarak kalır. Otomatik agent dispatch, tekrar deneme döngüsü veya sahte PASS yoktur.
- New HEAD/base or meaningful feedback starts a new cycle. CI-only changes refresh GAP binding without repeating Review when source/feedback identity is unchanged.

Privileged trust boundary:

- `pull_request_target` yalnız `github.workflow_sha` ile protected main kaynağını checkout eder ve checkout SHA'sını doğrular.
- PR HEAD checkout edilmez, dependency kurulmaz, build/test/import/execute edilmez.
- User-controlled comment/event content only parsed as data by trusted JS, never interpolated into shell.
- Permissions are limited to repository contents read, PR/issues comments, read access to CI checks/statuses/actions, and checks write solely to publish/update the single exact-HEAD PR Quality check-run.
- The two narrow `zizmor: ignore[dangerous-triggers]` suppressions apply only to reviewed `pull_request_target` and `issue_comment` triggers. There is no workflow-wide suppression. Unused `workflow_run` processing is intentionally absent.

## 7. Required checks versus optional provider services

The canonical catalogue is `quality/ci/check-catalog.json`:

- `branchRulesetRequiredContexts`: actual protected-main contexts and publisher IDs.
- `plannerChecks`: native CI producer checks and their impact selection.
- `coverageRequiredChecks`: native PG16/browser/static acceptance evidence.
- `advisoryProviderChecks`: optional external providers, currently Codecov patch status.

The active live branch ruleset is authoritative. It currently expects six contexts: Foundation static checks, API backend build, B22 browser acceptance/document scanner, CodeQL JavaScript/TypeScript, CodeQL Actions and PR Feedback Preflight (configured GitHub App publisher). Re-query live ruleset and integration IDs before merge; this list is not a permanent substitute for API verification.

Codecov's 100% changed-line target remains an aspiration when available. Codecov check failure, absent token, missing report or service outage cannot make Foundation fail, fail `ciSettled`, invalidate the learning checkpoint, block GAP or prevent Ready. Codecov status is excluded from mandatory check catalog/fingerprint. Native unit, API build, PG16, Chrome, native Windows/Authz and security scan evidence remains required based on the real impact plan and branch rules.

Codex/Copilot activity by itself never blocks. Any substantive provider comment that does exist remains feedback and must be adjudicated; optional provider means service absence is tolerated, not unresolved feedback is ignored.

## 8. Reports, finding ledger and feedback

Current report schemas:

- Review: `REVIEW-PROVENANCE-v3` — `.agents/skills/independent-pr-review/SKILL.md`
- GAP: `TASK-GAP-AUDIT-v4` — `.agents/skills/task-completion-audit/SKILL.md`

Every report is retained as an immutable audit record. A historical PASS is never assumed current. Exact target, HEAD/base, task request, schema and fingerprints are validated. Prior adverse report versions must be reconciled by exact immutable receipt version.

Every finding has a stable ID and 64-hex content fingerprint. Later reports carry prior findings forward unchanged and close each with RESOLVED (source + regression/acceptance evidence), NOT_A_FINDING (adjudication evidence) or ACCEPTED (tracking issue, owner and explicit authority). Report-level `resolves` without stable finding continuity is insufficient.

Feedback inventory classes:
- ACTIONABLE: ordinary review comments, inline comments, unresolved review threads or individual open findings.
- INFORMATIONAL: assessed records that contain no actionable defect.
- AUDIT_RECORD: structured review/GAP receipts retained as historical evidence.

Only a valid current PASS that resolves the exact receipt and all its stable findings may auto-dispose that audit-record item. Ordinary comments, findings, malformed/stale reports and unresolved threads retain explicit assessment.

A malformed report-shaped reply with an exact `request_key` tied to a genuine GitHub Actions task is retained in the immutable Review/GAP receipt history but excluded from the source-feedback digest, so it cannot invalidate the task it is answering. A later report must explicitly reconcile that exact comment version with an extra `feedback_dispositions` object using `key: "conversation:<commentId>"` and `receipt_version: "<commentId>:<SHA-256(JSON.stringify([updated_at, body]))>"`; do not use `version` for this separate audit-receipt entry. A malformed or legacy report that is not bound to a genuine task remains ordinary source feedback and uses the normal 64-hex `version` disposition.

**Zero unresolved review threads is mandatory.** Never resolve a thread, dismiss a review or edit away a finding to make the gate green. Fix it and reply with concrete evidence; use GitHub's ordinary resolution mechanism. Review status, thread state and feedback dispositions are separate conditions.

Independence is based on actual execution separation/provenance, not the shared GitHub login or a model name. If evidence is unknown, report `UNVERIFIED`; that alone is non-blocking. Positive evidence that writer and reviewer were the same execution is a blocker.

## 9. Reviewer handoff checklist

For each current task request:

1. Read the most recent task comment and copy exact PR/HEAD/base, feedbackVersion, request_key and item inventory.
2. Read the matching skill file in full.
3. Use a separate read-only ChatGPT conversation, independent person, or local/browser agent that did not author the code.
4. Fetch the PR raw diff and every changed file; read relevant unchanged consumers, tests, workflows, AGENTS/ADR rules, and all feedback records. Do not rely solely on the coder's summary.
5. Perform the required independent source/security/test reasoning. Clearly separate PASS, CHANGES REQUIRED, BLOCKED and NOT TESTED.
6. Publish the complete structured report as a new PR conversation comment with exact request fields. Never edit the request comment or manufacture an approval.
7. The report event causes automatic re-evaluation once the orchestrator is available on main.

No Codex subscription, Copilot entitlement, Codecov subscription, separate reviewer GitHub account or manual dispatch is assumed for ordinary future PRs. The PR #955 bootstrap procedure above is the sole initial-deployment exception.

## 10. Validation and stop/merge rules

Focused local suites from the repository root (Node version pinned by CI):

```bash
node --test quality/automation/review-gate.test.mjs quality/automation/pr-quality-orchestrator.test.mjs
node --test quality/automation/documentation-consistency.test.mjs quality/automation/session-contract.test.mjs quality/automation/task-completion-gate.test.mjs quality/automation/repo-pulse.test.mjs
node --test quality/ci/ci-impact-plan.test.mjs quality/ci/docs-only-classifier.test.mjs quality/ci/acceptance-gate.test.mjs quality/ci/coverage-policy.test.mjs
```

GitHub Actions adds the Foundation static suite, API build, applicable isolated PG16 and browser acceptance, CodeQL, Gitleaks, actionlint and zizmor. Inspect actual completed runs/jobs/logs for the exact HEAD. Skipped jobs are not PASS unless an exact trusted planner result justifies NOT_APPLICABLE/REUSED. B22's aggregate fail-closed result must not be treated as an independent app regression when its required static producer failed; fix the actual producer cause first.

**Coder stop point:** All in-scope changes and remediation done; exact HEAD/base and feedback stable; required native CI/security successful; PR description and this runbook complete; PR conflict-free; no unresolved review threads; independent Review task has been published (normal future PRs via event workflow, #955 through bootstrap). At that point the coder stops and hands the exact PR/HEAD/base and evidence to a genuinely separate read-only reviewer. The coder does not write Review/GAP PASS, does not set Ready and does not merge.

After Review PASS, the valid learning checkpoint and independent GAP Audit are required. If either asks for changes, a coder may resume, fix only supported findings, update evidence, rerun checks and hand the changed SHA to a new independent reviewer.

Only after both independent reports and all gates pass may an authorized merge actor re-read #208/current AGENTS policy, current main, active ruleset, exact-HEAD CI and every thread, then use normal protected squash merge. `mergeable=true`, green CI or draft=false alone is not merge permission.
