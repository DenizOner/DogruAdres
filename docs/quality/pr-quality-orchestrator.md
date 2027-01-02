# PR Kalite Orkestrasyonu — Uygulama ve Devir Rehberi

## 1. Amaç ve kapsam

Bu belge PR #955 ile eklenen kalite orkestrasyonunun tek operasyonel devir kaynağıdır. Yeni bir coder, Task Lead veya bağımsız denetçi, bu sohbetin geçmişine erişmeden depodaki kaynakları ve canlı GitHub kayıtlarını okuyarak çalışmaya devam edebilmelidir.

Orkestratör; kanıt toplama durumunu, görev sırasını, raporların doğrulanmasını ve PR durumunu yönetir. **Kod yazmaz, bağımsız denetim yapmaz, agent API çağırmaz, PR merge etmez ve deployment yapmaz.** Yeni bir exact request key oluştuğunda tek kalıcı `PR Quality Process` status comment içine bir kez `@codex review` (Review) veya `@codex` (GAP) görevi yazar. Aynı request için sonraki status düzenlemelerinde mention tekrar yayımlanmaz; böylece check/reconciliation olayları agent'ı yeniden başlatmaz. Codex entegrasyonu cevap vermezse aynı bağımsız görev yerel/browser agent veya bağımsız insan reviewer tarafından tamamlanabilir. Standart Codex review özeti tek başına özel REVIEW/GAP receipt yerine geçmez; yalnızca görev sözleşmesine uygun, exact request'e bağlı rapor akışı ilerletir.

**Harici sağlayıcının hizmeti zorunlu değildir; sağlayıcı metriği native kalite kanıtının yerine geçmez.** Codex, Copilot ve Codecov hesabı/kredisi olmadan da reviewer/auditor görevi alternatif bağımsız agent/insanla yürütülebilir. Codecov'un %100 patch hedefi bilgilendirici telemetridir; ölçüm düşük, eksik veya biçimsiz olsa da tek başına merge kapısı değildir. Gerçek yürütülebilir kapsam eksikleri, trusted-main exact-base baseline ve Foundation'ın exact-HEAD AST/LCOV `coverage-completeness.mjs` kontrolü tarafından engellenir. Provider raporları CI durum yorumunda görünür kalır; feedback, Review/GAP bulgusu veya yapay test üretme gerekçesi olmaz. Native source testleri, gerekli güvenlik taramaları, ilgili PostgreSQL/browser acceptance ve live GitHub branch-ruleset kontrolleri her durumda zorunlu kalır.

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

**Kaynak repository güven sınırı:** Orkestratör yalnızca `DenizOner/DogruAdres` deposunda açılmış PR head'leri üzerinde yetkilidir. Aynı `main` dalına açılmış olsa bile fork kaynaklı PR'lar; `pull_request_target` / review event payload'ında ve her canlı PR okumasında `head.repo.full_name` kontrol edilerek reddedilir. Kaynak repo alanı yoksa veya GitHub'da artık çözümlenemiyorsa karar fail-closed `SKIP` olur. Aynı depodaki feature branch'ler bu kuraldan etkilenmez. Event payload'ı yalnız erken filtreleme içindir; schedule ve issue-comment akışları da aynı canlı kaynak-repo kontrolünden geçer.

## 3. Sorumluluklar

**Coder / Task Lead:** Kaynak ve test düzeltmeleri; her geri bildirimi değerlendirme; CI ve güvenlik kanıtını doğrulama; öğrenme kaydının doğruluğu; inceleme talebinin doğru SHA'ya bağlanması. Kod yazarı, aynı değişiklik için bağımsız denetçi olamaz.

**Bağımsız PR Reviewer:** `.agents/skills/independent-pr-review/SKILL.md` talimatıyla salt-okunur, ham diff ve tam kaynak incelemesi; değişen dosyalarla ilgili değişmemiş consumer/test/workflow kaynakları; güvenlik ve yetki sınırları; test kanıtları. İlk REVIEW sonucu tek PR conversation report comment olarak yayımlanır; sonraki koşularda aynı comment ID düzenlenir. Şema `REVIEW-PROVENANCE-v3` olur.

**Bağımsız GAP Auditor:** `.agents/skills/task-completion-audit/SKILL.md` talimatıyla kapsam/requirement/criterion/acceptance kanıtının bağımsız doğrulaması. İlk GAP sonucu tek PR conversation report comment olarak yayımlanır; sonraki koşularda aynı comment ID düzenlenir. Şema `TASK-GAP-AUDIT-v4` olur.

**Orkestratör:** Canlı GitHub verisini tekrar okur, rapor şemasını ve fingerprint/request/receipt ilişkisini doğrular, öğrenme checkpoint'ini yazar ve tek durum yorumunu günceller. Bağımsız denetim yapmaz, deploy etmez ve hiçbir koşulda doğrudan merge API'si çağırmaz. Son kalite kapıları geçtiğinde yalnızca exact HEAD precondition ile GitHub per-PR squash auto-merge özelliğini etkinleştirir; nihai merge işlemini tüm branch-protection koşulları sağlandığında GitHub gerçekleştirir.

## 4. Kalite aşamaları ve durum makinesi

Güvenilir workflow: `.github/workflows/pr-quality-orchestrator.yml`  
Saf durum politikası: `quality/automation/pr-quality-orchestrator.mjs`  
GitHub API adaptörü: `quality/automation/run-pr-quality-orchestrator.mjs`

Normal sıra:

1. **Draft ve pre-Ready CI.** Başarısız, iptal edilmiş, bekleyen, bilinmeyen, publisher uyuşmazlığı olan veya eksik native CI/security/coverage kanıtı ilerlemeyi durdurur. Foundation'ın exact-HEAD AST/LCOV coverage-completeness kontrolü değişen çalıştırılabilir satırları zorunlu olarak denetler. Codecov ölçümü varsa aynı HEAD için ayrıca okunur ve native kanıtla RECONCILED / WAITING / UNRECONCILED şeklinde raporlanır; Codecov tek başına Ready kapısı değildir. Draft aşamasındaki B22 aggregate context, workflow tasarımı gereği üretici job'lar çalıştırılmadığı için tek başına tam browser/ClamAV kanıtı sayılmaz.
2. **Ready geçişi ve post-Ready CI.** Pre-Ready kontroller geçince PR Ready durumuna alınır; bu event üç gerçek B22 üreticisini başlatır: Chrome Core, B22 Audit Lease/Native Worker Recovery ve B22 Chrome Vehicle/Admin/Verification. Her birinin aynı HEAD için GitHub Actions App tarafından tamamlanmış ve başarılı check-run kanıtı zorunludur. Aggregate B22 başarısı bu üretici kanıtlarının yerine geçmez. Ready olayı, tam CI turunu tekrarlamak yerine doğrulanmış eski Foundation kanıtını yeniden kullanır; ham LCOV raporları ve exact-HEAD coverage completeness kontrolü yine değerlendirilir. Bağımsız Review görevi ancak bu üç üretici ve tüm diğer exact-HEAD CI/security kontrolleri geçtikten sonra yayımlanır. Bu sırada auto-merge açılmaz.
3. **Independent PR Review.** Görev tek status comment içinde bir kez `@codex review` ile başlatılır. Denetçi v3 skill'ini uygular ve `REVIEW-PROVENANCE-v3` raporunu ilk seferde tek bir conversation comment olarak yayımlar; sonraki Review çevrimlerinde aynı comment ID'sini düzenler. Raporda `request_key`, `feedbackVersion`, tüm `feedback_dispositions`, kararlı `finding_registry`, kaynak/test kanıtı ve `learning_record` bulunur.
4. **Learning checkpoint.** Geçerli Review PASS'ten sonra orkestratör raporun doğrulanmış learning kaydını PR body içindeki tek öğrenme slotuna yazar. Kayıt, tam Review receipt sürümlerine bağlanır. Review receipt değişirse eski analiz geçersiz olur.
5. **Independent GAP Audit.** Orkestratör exact learning checkpoint, feedback ve settled CI fingerprint için aynı status comment'e tek GAP görevi ekler; ilk handoff'ta bir `@codex` mention kullanır. Denetçi v4 skill'ini uygular; ilk GAP rapor comment'ini oluşturur ve sonraki GAP çevrimlerinde aynı comment ID'sini düzenler.
6. **Son kalite geçidi ve auto-merge.** Current Review PASS + learning checkpoint + current GAP PASS + settled native CI + eksiksiz feedback disposition + sıfır unresolved review thread birlikte sağlanmalıdır. PR zaten Review öncesinde Ready yapılmıştır. Orkestratör ancak tüm son koşullar geçince GitHub'ın per-PR squash auto-merge özelliğini GraphQL ile etkinleştirir; doğrudan merge API çağırmaz. Repository'de Allow auto-merge açıksa GitHub required checks, approval ve branch-protection koşulları tamamlandığında merge işlemini kendisi yapar. Auto-merge etkinleştirilemezse status comment açık blocker gösterir.

Tek bir kalıcı kalite durum yorumu yerinde güncellenir. Durum yorumunda current HEAD/base, Source, GitHub PR status, Pre-Ready CI, Post-Ready CI, Independent Review, Learning, Independent GAP ve Auto-merge ayrı satırlarda gösterilir. `READY (Draft değil)` yalnız GitHub PR'ın Draft olmadığını belirtir; post-Ready üreticilerinin veya bağımsız Review'in tamamlandığı anlamına gelmez. Blocker listesi ve sıradaki aktör de aynı yorumda yer alır. Agent görev metni de aynı yorumun içinde taşınır; Review ve GAP raporları iki ayrı conversation comment olarak kalır ve her biri yalnız kendi sabit comment ID'si üzerinde güncellenir. Her düzenlemeden önce eski raporun tam gövdesi, updated_at değeri, yazarı ve comment-ID + SHA-256 receipt sürümü status yorumundaki ayrı Review/GAP arşivine sıkıştırılarak kaydedilir. Arşiv sürüm hash'i, comment ID + updated_at + tam gövde ile yeniden doğrulanır; arşiv limiti aşılırsa geçmiş silinmez, edit/gate güvenli biçimde durur. Status yorumu yalnız koordinasyon ve iki ayrı geçmişin taşıyıcısıdır; bağımsız rapor veya CI kanıtı değildir.

## 5. İlk kurulum sınırı ve PR #955

Normal PR'larda **hiçbir `workflow_dispatch`, manuel gate assessment veya owner rerun yoktur**. Orkestratör main'e alındıktan sonra PR lifecycle/CI/feedback/Review/GAP olayları kendi kendini ilerletir.

GitHub, ayrıcalıklı `pull_request_target` workflow tanımını PR head'inden değil base/default branch'ten yükler. Bu nedenle PR #955, kendi içinde tanımladığı yeni orkestratörü merge öncesinde çalıştıramaz. Bu bir kalite muafiyeti değildir: PR955 de bütün native CI/security kontrollerini, bağımsız Review PASS, final learning checkpoint ve bağımsız GAP PASS aşamalarını geçmek zorundadır.

**Mevcut legacy publisher güvenli bir son-kapı bootstrap'i değildir.** Live ruleset #25801749, `PR Feedback Preflight — exact HEAD review, GAP & learning` check bağlamını GitHub Actions App ID `15368` ile zorunlu tutuyor. Main'deki `PR Feedback Preflight` workflow'u aynı bağlamı yayımlayabilir; ancak main'deki `review-gate.mjs` sürümü Review v2 ve GAP v3 sözleşmelerindedir. PR955'in yeni sözleşmeleri olan REVIEW-PROVENANCE-v3, TASK-GAP-AUDIT-v4, stable finding registry ve `learning_record` checkpoint bağlarını tam değerlendirmiyor. Yalnız check adı ve App ID eşleşmesi yeterli kanıt değildir. Bu nedenle mevcut legacy workflow'u `stage=check` ile çalıştırmak yasaktır: ya yeni raporları reddeder ya da yeni kalite kapılarını gerçekten doğrulamadan eski mantığı çalıştırır.

PR955 için güvenli bootstrap sırası:

1. Kaynak/test düzeltmeleri, exact-HEAD native CI ve güvenlik kontrolleri tamamlanır. Güncel Codecov ölçümü varsa exact-HEAD Foundation AST/LCOV kanıtıyla uzlaştırılır; ölçüm tek başına ne başarı ne de başarısızlık kararıdır.
2. Orkestratör PR head'inde olduğundan henüz çalışamaz. CI/source ön koşulları geçince PR, bu tek kurulum için güvenilir bir yetkili işlemle Ready-for-review yapılır. Bağımsız reviewer `node quality/automation/review-gate.mjs bootstrap-request 955 review` salt-okunur helper'ıyla exact request key, HEAD/base, feedbackVersion ve reviewFingerprint alır. REVIEW-PROVENANCE-v3 raporunu ilk seferde tek conversation comment olarak yayımlar; sonraki Review koşuları aynı comment ID'sini düzenler.
3. Review PASS'teki doğrulanmış `learning_record`, ayrı ve denetlenebilir learning checkpoint'e dönüştürülür. PR955 bootstrap'ında yeni event-driven orchestrator main'de olmadığı için bu yazım henüz otomatik değildir; normal PR'larda orkestratör kendisi yazar.
4. Settled CI ve final learning checkpoint sonrasında bağımsız GAP auditor `bootstrap-request 955 gap` ile exact GAP request key, CI fingerprint ve checkpoint sürümünü alır. TASK-GAP-AUDIT-v4 raporunu ayrı tek conversation comment olarak yayımlar; sonraki GAP koşuları aynı comment ID'sini düzenler.
5. PR955'in required check'ini güvenli biçimde yayımlayabilmek için trusted default-branch gate kodu, yeni Review v3/GAP v4/learning sözleşmelerini anlayacak şekilde main'e yerleştirilmelidir. Bu migration mevcut required context adını ve Actions App ID `15368` publisher kimliğini korur; ruleset gevşetilmez, PR head kodu ayrıcalıklı token altında çalıştırılmaz ve yeni raporlar tüm final gate'lerden geçirilir.
6. Bu trusted main migration ayrı bir PR gerektirir. Şu anda böyle bir migration PR açılmamıştır. Gerçek Review v3/GAP v4 raporları ve yeni öğrenme kaydıyla main gate uyumluluğu kanıtlanmadan legacy `stage=check` dispatch yapılmaz. Ayrı migration PR açılması için repository sahibinin onayı gerekir.

Migration main'e alınıp gerçek rapor sözleşmeleriyle doğrulandıktan sonra PR955'in final required check'i trusted default-branch publisher tarafından exact HEAD üzerinde yeniden değerlendirilebilir. PR955 merge olduktan sonra yeni orkestratör main'den çalışır; sonraki PR'larda Review, learning, GAP ve aynı required check event-driven ilerler. Normal PR akışında hiçbir manual dispatch, assessment JSON veya workflow rerun gerekmez.

Bu bootstrap sınırı yalnız ilk kurulum içindir; bağımsız audit şartlarını kaldırmaz. Required check adı/publisher kimliği veya branch protection gevşetilmez. PR955 coder görevi ise exact-HEAD native CI/coverage/security kapıları geçtikten, PR Ready durumuna alındıktan ve bağımsız Review handoff'u hazırlandıktan sonra sona erer.

## 6. Trigger, security boundary and idempotency

Normal active event triggers are `pull_request_target`, `issue_comment`, `pull_request_review`, `pull_request_review_comment`, relevant `check_run`, and `workflow_run` completion events for the explicit native CI workflow allow-list. GitHub does not emit a usable `check_run` wake-up for checks created by GitHub Actions; `workflow_run` therefore supplies the immediate completion signal. The orchestrator treats the run payload only as an untrusted wake-up hint, accepts only allow-listed PR workflow names with `event=pull_request`, correlates the immutable `head_sha` to a currently open main-target PR, and then re-reads the complete live PR/CI state. It never downloads the upstream run's artifacts, checks out that workflow's commit, or executes PR/upstream code. The orchestrator workflow itself is not in the allow-list, preventing self-trigger loops.

The separate PR Gate GitHub App source exists but has not been registered, installed or deployed; therefore its `PR Feedback Gate — Live Freshness` commit-status event is deliberately not an active orchestrator dependency. If that App is deployed later, a narrowly pinned status wake-up can be enabled after real webhook verification. No such status is assumed today.

A 15-minute scheduled reconciliation remains the recovery backstop for missed, delayed, or coalesced webhook deliveries. It enumerates all open main-target PRs and re-evaluates their live state. It is not an agent retry and does not post a new Review/GAP task when a valid task with the same request key already exists. It also refreshes the one status comment and one exact-head check-run idempotently.

All orchestrator executions share one repository-wide concurrency lane. This deliberately serializes PR events to prevent duplicate task/comment/check-run creation across simultaneous review, check, workflow-run and comment events. GitHub retains one running and one pending run for a concurrency group; newer events may replace a pending run. The 15-minute scheduled sweep recovers coalesced/missed events by scanning all open main-target PRs. Each candidate PR is isolated in its own try/catch: a malformed snapshot or transient API/auto-merge failure for one PR is reported and marks the workflow run failed, but does not stop later PRs in the same sweep. Every candidate is re-read from live GitHub state; no stale event payload is used as acceptance evidence.

Self-trigger prevention is identity-based:

- If the one combined PR Quality status comment is deleted, the matching `issue_comment.deleted` payload is accepted only when it contains the full comment body, the exact GitHub Actions bot identity and a valid status envelope for the same PR. The runner adds that payload as a read-only recovery seed, replays its compressed audit ledger into a newly created status comment and never PATCHes the deleted comment ID. An incomplete or invalid deletion payload fails closed rather than publishing an empty replacement ledger.

- Comments posted with the workflow's `GITHUB_TOKEN` do not start a new Actions workflow run; the same orchestration run publishes its task and status together. Independent user/app-authored report comments do wake `issue_comment` and trigger one live-state evaluation.
- An `issue_comment` event wakes the evaluator from the default branch for any PR, so the runner first re-reads the actual PR and refuses every status/check/learning/auto-merge mutation unless its live `baseRef` is exactly `main`.
- Exact genuine GitHub Actions status/request comments are not feedback; ordinary humans cannot suppress their comments by copying markers.
- Commit-status events are not currently subscribed. The PR Gate App is not deployed; its source-level webhook router has a shared exact-bot/marker filter for future installation, but the orchestrator does not rely on it.
- Its own final check-run names are excluded from wake-up routing.
- Status-comment edits do not trigger another run; task-comment edits/deletes do trigger a one-time repair evaluation.
- Review/GAP task creation and check-run updates are keyed to exact HEAD/base/feedback/CI/checkpoint identities and are idempotent.

The workflow always loads and executes only the protected-main workflow revision. It does not check out, install, execute, or source scripts/artifacts from a PR head. Event actors are wake-up signals only, never authorisation grants. The report parser and live REST snapshot enforce authorship, exact request identity and evidence independently.
## 7. Required checks versus optional provider services

The canonical catalogue is `quality/ci/check-catalog.json`:

- `branchRulesetRequiredContexts`: actual protected-main contexts and publisher IDs.
- `plannerChecks`: native CI producer checks and their impact selection.
- `coverageRequiredChecks`: native PG16/browser/static acceptance evidence.
- `advisoryProviderChecks`: optional external providers, currently Codecov patch status.

The active live branch ruleset is authoritative. It currently expects six contexts: Foundation static checks, API backend build, B22 browser acceptance/document scanner, CodeQL JavaScript/TypeScript, CodeQL Actions and PR Feedback Preflight (configured GitHub App publisher). Re-query live ruleset and integration IDs before merge; this list is not a permanent substitute for API verification.

Codecov is not a required branch-ruleset/native CI context. Its patch target (100%, zero threshold) remains an optional provider metric, but a measured exact-HEAD result is not ignored. The orchestrator reads the `codecov/patch` Check Run only from Codecov App ID 254 and validates its displayed percentage against the canonical 100% target. A below-target measurement is marked `RECONCILED` only when the exact `Foundation exact-SHA coverage aggregation` job from GitHub Actions App ID 15368 is tied to the live HEAD and to the trusted Foundation workflow run. That job runs `coverage-completeness.mjs` against the exact PR base/head and proves all changed executable lines through the TypeScript AST, normalized LCOV and source-evidence matrix. While native proof is running, the status says WAITING_FOR_NATIVE_PROOF; if it is missing or fails, the status says UNRECONCILED and the required Foundation static check remains the readiness/merge gate. A malformed provider output is shown as UNPARSEABLE / ADVISORY, not promoted to a separate gate. No measured report, or only quota/credentials/service-status notices, remains advisory so provider outages do not stop delivery. These rules never justify behaviorless tests, line-shape changes or coverage-ignore directives; declaration/signature lines excluded by the AST executable-line contract do not require artificial tests.

Codex/Copilot activity by itself never blocks. Any substantive Codex/Copilot review comment remains feedback and must be adjudicated. Codecov status/quota notices remain telemetry and do not create source-feedback dispositions. A measured current-HEAD deficit is adjudicated by the exact-HEAD Foundation executable-line coverage proof and appears as TARGET MET, RECONCILED, WAITING_FOR_NATIVE_PROOF or UNRECONCILED in the PR status comment. Optional-provider status means service absence is tolerated, not that native coverage evidence can be omitted.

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
6. İlk seferde tek bir PR conversation report comment oluştur. Daha sonraki aynı-stage audit runs için aynı report comment ID'sini PATCH ile düzenle; yeni report comment açma. Status comment'e dokunma ve gerçek olmayan approval üretme.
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

**Coder stop point:** All in-scope changes and remediation done; exact HEAD/base and feedback stable; required native CI/security successful; PR description and this runbook complete; PR conflict-free; no unresolved review threads. On ordinary future PRs, the event workflow publishes the exact independent Review task itself. For PR #955, the new orchestrator cannot run before it is merged to `main`; no manual dispatch is used. Once pre-Ready exact-HEAD source/static/build/test/security checks pass, the authorized coder marks this one-time bootstrap PR Ready so GitHub starts the three real B22 producers. The coder then waits for every B22 producer and all other full exact-HEAD CI/security checks to pass before handing the exact PR/HEAD/base to a genuinely separate read-only reviewer. The coder does not create or author Review/GAP reports, does not write the learning checkpoint, does not manually publish the required check and does not merge.

After Review PASS, the valid learning checkpoint and independent GAP Audit are required. If either asks for changes, a coder may resume, fix only supported findings, update evidence, rerun checks and hand the changed SHA to a new independent reviewer.

Only after both independent reports and all gates pass may GitHub auto-merge complete the merge when the repository's auto-merge setting is enabled and every required approval/status/ruleset condition is satisfied. If auto-merge is disabled, the PR remains Ready for an authorized maintainer. The orchestrator never calls the merge API. Re-read #208/current AGENTS policy, current main, active ruleset, exact-HEAD CI and every thread before changing merge policy. `mergeable=true`, green CI or draft=false alone is not merge permission.
