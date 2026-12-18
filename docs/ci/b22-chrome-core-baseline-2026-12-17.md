# B22 Chrome Core — baseline, senaryo envanteri ve bağımlılık sınırları

**Tarih:** 17 Aralık 2026  
**Repo:** DenizOner/DogruAdres  
**Baseline main HEAD:** a6aecf79e15191a7c23ec25938526ecf083d90dc  
**İlgili workflow:** .github/workflows/identity-organization-foundation.yml  
**Workflow ID:** 387945085  
**İlgili job ID:** b22-browser-core  
**Bu raporun kapsamı:** Issue #866 — baseline ve senaryo envanteri. Bu dosya bir uygulama/CI PASS iddiası değildir; ölçülmüş tarihsel CI kayıtları ile kaynak-kod envanterini ayırır.

## 1. Ölçüm yöntemi ve gerçek CI baseline

Ölçüm, GitHub Actions job/step API zaman damgalarından alınmıştır. Süreler gerçek zaman damgası farklarıdır; Chrome süresi, B22 real Chrome step'inin tam çalışma süresidir. İşin tamamı ise checkout, Node/Bun setup, dependency install, ClamAV prep/probe, provenance ve upload adımlarını da kapsar.

| Workflow run | PR head SHA | B22 job | Chrome step | ClamAV imza hazırlığı | ClamAV probe |
|---|---|---:|---:|---:|---:|
| [50037388315](https://github.com/DenizOner/DogruAdres/actions/runs/50037388315) | 3ba97e0278899a0ea04bc7eb2807352259c3ea92 | 27:02 | 25:04 | 1:06 | 0:09 |
| [50029026499](https://github.com/DenizOner/DogruAdres/actions/runs/50029026499) | c2a84934901c9fb2be31692a4f7c34f06411fc54 | 26:03 | 24:27 | 0:31 | 0:09 |
| [50019542255](https://github.com/DenizOner/DogruAdres/actions/runs/50019542255) | ec5f8d63e97041fe8fa1bb38b4c383360deea53e | 27:51 | 25:15 | 1:40 | 0:09 |
| [49992341904](https://github.com/DenizOner/DogruAdres/actions/runs/49992341904) | 612ba333b0e93db714affef969141fac337f27ec | 25:59 | 24:39 | 0:23 | 0:09 |

| İstatistik | B22 Chrome step | B22 job toplamı |
|---|---:|---:|
| Ortalama | **24:51** | **26:44** |
| Medyan | **24:52** | **26:33** |
| En kısa | 24:27 | 25:59 |
| En uzun | 25:15 | 27:51 |

**Yorum:** Bu dört başarılı koşuda Chrome/Medusa kabul aşaması job toplamının ana bölümüdür. ClamAV imza hazırlığı 23–100 saniye aralığında değişirken Chrome step'i 24:27–25:15 aralığında kalmıştır. ClamAV testini kaldırmak, mock'lamak veya Chrome testini gevşetmek performans çözümü değildir. Ölçümden çıkarılabilecek güvenli sonuç, ilk optimizasyon hedefinin monolitik Chrome/Medusa test akışı olduğudur.

**Sınır:** Bu tarihsel kayıtlar alt senaryo süreleri vermez. Henüz suite seviyesinde gerçek ölçüm bulunmuyor; yeni zamanlama enstrümantasyonu ve sonrasında en az üç karşılaştırılabilir workflow koşusu gereklidir. Bu nedenle bu rapor paket başına süre veya hızlanma yüzdesi iddiası taşımaz.

### Kaynak kimliği kontrolü

Dört run'da şu iki test dosyasının blob SHA değeri main ile aynıdır:

- store-ui.exec.ts: 8d69d7368db2133cf67de47c2ba46113d4cc6ad1
- foundation-medusa-cli.pg16.test.ts: fd5077825b1c0bfacd58ba5b40c98c1df42f63dd

Workflow YAML dosyasının tüm dosya SHA'sı dört run'da aynı değildir; ancak dört run'da da aynı adlı B22 producer job ve aynı Chrome/ClamAV adımları yürütülmüştür. Bu nedenle süreler aynı senaryo kaynak kodu için tekrar ölçümüdür; workflow dosyasının tüm repository snapshot'ının birebir aynı olduğu iddia edilmez.

## 2. Bugünkü job ve gerçek yürütme sırası

Workflow job b22-browser-core:
- ubuntu-24.04, GitHub-hosted runner.
- PostgreSQL 16.15 disposable service; Redis 7.4-alpine service.
- Node 24.22.1, Bun 1.4.2, lockfile ile frozen install.
- Gerçek ClamAV daemon/signature database ve clean PNG, EICAR, izolasyonlu raster/PDF preview probe.
- Gerçek Chrome, HTTPS/loopback, native Medusa ve PG16 kabulü.
- Job sonunda b22-core-provenance artifact üretimi.

B22 harness foundation-medusa-cli.pg16.test.ts tek B22 scope'u (b22-ui) için çalışıyor. Ana akışın sırası:
1. Task-owned rastgele PostgreSQL child DB hazırlığı ve gerekli native Medusa fixture/migration hazırlığı.
2. store-ui.exec.ts için B22_UI_PREPARE=true fixture/preparation aşaması.
3. Aynı task-owned test sınırında activation-a.pg16.ts native activation/readback.
4. store-ui.exec.ts tam Chrome/HTTPS/PG16 akışı.
5. Aynı harness ve disposable DB üstünde audit-worker.exec.ts native audit recovery/worker testleri.
6. produce-provenance.mjs ile b22-core-provenance artifact'ı.

Harness invoke() içinde mevcut üst seviye timeout:
- store-ui.exec.ts full run: 1,740,000 ms (29 dk)
- audit-worker.exec.ts: 360,000 ms (6 dk)
- diğer invocation'lar: 210,000 ms (3.5 dk)

Bunlar timeout bütçesidir; gözlenmiş süre veya hedef süre değildir.

## 3. Suite envanteri ve ayrıştırma için mevcut sınırlar

Ana dosya packages/api/integration-tests/postgres/store-ui.exec.ts 740,911 byte / 11,233 satır ve tek bir export default async function({container}) olarak tanımlıdır. 43 import bildirimi (çok satırlı import blokları dahil) ve **113 line-start PASS B22 kanıt marker'ı** vardır.

Mevcut kaynak bölgeleri aşağıdaki envanter için başlangıç noktasıdır. Satır sınırları mevcut dosyanın bugünkü sırasını gösterir; bunlar bağımsız job sınırı olarak onaylanmış değildir. Aynı testin çağırdığı actor, native Seller, Cart, browser veya audit state başka bölgelerce tüketiliyor olabilir.

### Identity / Store application bootstrap and administration

**Kaynak bölgesi:** L371–L2,770

Person, primary identity, Owner/Staff/Member, private Organization drafts, Store application/submission, review, grants and membership paths.

### Native Customer / Buyer and Store catalogue / Offer

**Kaynak bölgesi:** L2,933–L4,406

Native Customer ownership, Seller and Region links, BuyerOrg price groups, catalog, Offer visibility, follows, suspension and multi-Store Buyer scope.

### Cart / split-order / Seller attribution / Store operations

**Kaynak bölgesi:** L4,409–L7,673

Cart attribution and checkout gates, protected Owner/Member rights, Seller lifecycle and native approval; the Redis Cart crash/recovery helper is invoked at L5,617.

### Session, policy, cross-role and Organization workflows

**Kaynak bölgesi:** L7,649–L9,773

Stale/locked session, MFA, permission and policy, Organization activity/drafts, race and browser privacy cases.

### Document scanning / application review / signup / rate limits

**Kaynak bölgesi:** L9,809–L11,186

Real ClamAV-backed PNG/PDF preview and reviewer UI, corrections/withdrawal/approval, personal signup and HTTPS source-rate limits.


### Tüm mevcut B22 line-start PASS marker envanteri

Liste, kaynak dosyadaki tam PASS B22 satırlarını ve başlangıç satırlarını içerir. Bu kayıtlar doğrulama kanıtıdır; yeni shard'larda marker'ların kaybolmasına, kısaltılarak taklit edilmesine veya başka job tarafından üretilmiş gibi gösterilmesine izin verilmemelidir.

- store-ui.exec.ts:371 — PASS B22 test fixture: two native primary identities prepared for existing signed R1 preflight
- store-ui.exec.ts:608 — PASS B22 Chrome: M0 canonical Person private mobile GET, real UI save and PG16 readback, audit/outbox privacy, foreign query400, CSRF403, stale409, no duplicate mutation
- store-ui.exec.ts:686 — PASS B22 PG16: concurrent Person session creation and mobile POST obey Person-first lock; one no-op write, no deadlock
- store-ui.exec.ts:711 — PASS B22 Chrome: no personal launcher; old GET/POST 403, historic preference rows untouched
- store-ui.exec.ts:733 — PASS B22 native Mercur product workflow: draft persisted, only selected Seller linked; no visitor writer/permission claim
- store-ui.exec.ts:865 — PASS B22 Chrome: Owner Store draft saved, edited, reloaded with version and audit/outbox; stale409, CSRF403, foreign403; zero native Seller applications
- store-ui.exec.ts:950 — PASS B22 PG16/Chrome: global normalized Store name claim; case/NFKC/native legacy conflicts409, no second application or Seller
- store-ui.exec.ts:1241 — PASS B22 Chrome: paused company Store draft remains editable but native Owner submit is denied
- store-ui.exec.ts:1320 — PASS B22 Chrome: delayed native A draft reply cannot corrupt new B version; B durable update with browser-only malformed 200 remains uncertain, duplicate blocked, two private drafts, no Seller created
- store-ui.exec.ts:1378 — PASS B22 Chrome: native successful Store draft POST with parseable mismatched 200 JSON remains uncertain; single persistent B v3, one audit/outbox, no duplicate request or Seller application
- store-ui.exec.ts:1544 — PASS B22 Chrome/HTTP/PG16: platform company Store application pause/reopen, private Owner 403, CSRF 403, native pending on hold, old Store open, audit/outbox and no auto-approval
- store-ui.exec.ts:1554 — PASS B22 Chrome: real Staff Organization provision HTTP201 and protected Owner persisted, two canonical platform_staff audit/outboxes project safely; CSRF/foreign actor/revoked grant denied
- store-ui.exec.ts:1810 — PASS B22 Chrome/HTTP/PG16: native Mercur Seller approval holds company policy SHARE lock, concurrent platform disable waits then commits, one audit/outbox and current Owner notice; post-disable Owner application403; existing Store open; policy reopened
- store-ui.exec.ts:1811 — PASS B22 Chrome: Staff grant revoke waits during real native Seller approval; HTTP200 and Seller open before revoke commit, later Staff HTTP403; authoritative origin retained
- store-ui.exec.ts:2062 — PASS B22 Chrome: Owner grants and revokes private Member Store draft access; separate signed-in Member saves durable Organization draft, cannot submit/grant, revocation blocks stale GET/POST, audit/outbox/notifications retained, zero Seller
- store-ui.exec.ts:2612 — PASS B22 Chrome: two existing active grants with identical later name across page 1 and 4: no ambiguous individual revoke UI/HTTP/audit, both grants intact, zero Seller
- store-ui.exec.ts:2613 — PASS B22 Chrome: 101 active Members; cross-page identical no-invite names disabled, zero unauthorized grants/audit/outbox, unrelated Organization ignored; last identifiable Member grant/revoke and uncertain POST recovery, audit/outbox, foreign Person 403, invalid cursor 400, zero Seller
- store-ui.exec.ts:2770 — PASS B22 Chrome/PG16: revoked Member loses draft grant atomically; synthetic same-membership reactivation grants no automatic right; fresh Owner grant and canonical audit/outbox verified
- store-ui.exec.ts:2933 — PASS B22 native cart ownership: real Medusa Cart belongs to verified Customer, foreign and missing carts denied, Org not attributed, no payment or checkout
- store-ui.exec.ts:3069 — PASS B22 second Owner Store: real application and separate platform approval, two audited Org→Store links, native pending denied then approved; no automatic permission
- store-ui.exec.ts:3131 — PASS B22 Mercur 2.4 Store regions: two approved task-only Sellers explicitly linked to native Region; unapproved Seller excluded
- store-ui.exec.ts:3245 — PASS B22 native Store BuyerOrg group PriceList capability: native group+Offer-scoped TRY override selected only for matching Store/group; anonymous, foreign group and second Store kept base price; no Person Customer enrollment
- store-ui.exec.ts:3384 — PASS B22 Chrome: early authorized HTTPS GET plus repeated Store switches cannot clear a still-pending native grant; PG16 one write/one audit
- store-ui.exec.ts:3410 — PASS B22 Chrome: pending native grant POST A-B-A retains warning and unlocked controls; authorized HTTPS record recheck clears only after PG16 grant and single audit are confirmed
- store-ui.exec.ts:3471 — PASS B22 Chrome: group-picker Store-switch race: pending native HTTPS GET cannot lock new Store controls, previous result remains uncertain, selection resets; original Store works again
- store-ui.exec.ts:3535 — PASS B22 Chrome: F-01 real idempotent native grant + PG16, delayed 200 after same-Store Buyer edit cannot claim success for new Buyer; exact original-scope read reconciles, no extra audit
- store-ui.exec.ts:3629 — PASS B22 Chrome: Buyer catalogue native Seller page 1 and back to 0, bounded no-count HTTP and page 5 rejected, private TRY remains scoped, PG16 audit unchanged
- store-ui.exec.ts:3742 — PASS B22 Chrome: real native HTTPS revoke/PG16 single audit with browser-only synthetic terminal 503; A-B-A warning and authorized subsequent GET recovery, no second write
- store-ui.exec.ts:3761 — PASS B22 BuyerOrg native private TRY reference: real Chrome/HTTPS/PG16 active Store group grants only 950.25 TRY to Beta, other Store and Buyer base TRY; revoke and Seller suspension hide price, no checkout or audit writes
- store-ui.exec.ts:3766 — PASS B22 audited Store price group: real Owner Chrome grant/revoke, Mercur SellerCustomerGroup link, Buyer Org PG16 audit/outbox, foreign Person/Store/CSRF denied; no checkout
- store-ui.exec.ts:3811 — PASS B22 Chrome: F-02 native HTTPS/PG16 idempotent revoke, browser-only malformed 200 JSON remains uncertain; same-key POST blocked and authorized GET does not guess settlement; no extra audit
- store-ui.exec.ts:3889 — PASS B22 Buyer catalogue: real Chrome HTTPS and PG16 two published Mercur Offers under approved Buyer Org, foreign and forged scopes 403/400, no private inventory leakage and no audit writes
- store-ui.exec.ts:3890 — PASS B22 native TRY Offer list price: two seller-scoped Medusa prices on a shared native variant, EUR-only excluded, browser reference display, no checkout
- store-ui.exec.ts:3959 — PASS B22 Chrome: Buyer Organization Owner follows and unfollows approved Store; foreign/CSRF/replay denied, PG16 v1-v2 and two outboxed audits, no checkout
- store-ui.exec.ts:4056 — PASS B22 Chrome: active Beta Owner follows Store then unfollows after Seller Organization suspension removes all catalogue rows; selected Buyer-only list, PG16 v2 and two audits/outboxes, no checkout
- store-ui.exec.ts:4067 — PASS B22 suspended Seller Organization: real PG16 legal Owner status hides both approved Offers from active Buyer Beta; reactivation restores, no buyer bypass
- store-ui.exec.ts:4352 — PASS B22 two platform-approved Stores: each Store's buyer block separately denies whole multi-Store scope; unblock A cannot lift B; both unblocked restores 200, no cart writes
- store-ui.exec.ts:4353 — PASS B22 audited Owner Store Buyer Organization block: two-Store scope 403 if one blocked, idempotent unblock restores 200; no checkout
- store-ui.exec.ts:4405 — PASS B22 native Seller suspension: one Store suspends -> entire two-Store scope 403, native reopen -> 200; no checkout
- store-ui.exec.ts:4406 — PASS B22 real two-Store Offer Cart: native Mercur Offers and Medusa addToCartWorkflow persist 2 separate Seller links; Chrome read-only scope counts 2 with both Store origin links verified and checkout closed
- store-ui.exec.ts:4409 — PASS B22 audited Buyer Organization Cart attribution: real Chrome POST + Foundation PG16 audit/outbox, exact replay, foreign Customer/Organization denied, no Medusa cart mutation or checkout
- store-ui.exec.ts:4436 — PASS B22 linked Customer profile reload and buyer Organization privacy-safe UI check
- store-ui.exec.ts:4440 — PASS B22 Chrome: native Customer dual-proof, Alpha Member grant and independent Beta Owner eligibility; forged Customer 400, immutable Buyer attribution
- store-ui.exec.ts:4538 — PASS B22 Chrome/PG16: separate legal Organization Owner cannot reuse Alpha normalized Store name; Gamma original Seller retained
- store-ui.exec.ts:4829 — PASS B22 Mercur native split-order POST ingress: real Buyer/Owner/forged Bearer 401, zero OrderGroups, unchanged two-item Cart; no payment or checkout writer
- store-ui.exec.ts:4952 — PASS B22 Alpha/Gamma separate legal Seller Organizations and Beta legal Buyer: two native Offers/Cart, two platform-approved Owner-origin links, wrong issuer 403, each Store block denies full scope, cross-Buyer isolation, independent unblock and audit history, checkout closed
- store-ui.exec.ts:5032 — PASS B22 Owner role policy: fixed buyer.purchase keeps eligible HTTPS and PG16 checkout L despite legacy setting; zero OrderGroup
- store-ui.exec.ts:5033 — PASS B22 pre-revocation control: real Customer + immutable Beta Cart attribution + approved Gamma Store + active buyer.purchase passes Foundation L; zero-value Cart remains open
- store-ui.exec.ts:5138 — PASS B22 Chrome: authorized zero-value native Mercur split-order persisted one OrderGroup/Order and completed Cart with immutable Beta attribution; no payment or visitor checkout
- store-ui.exec.ts:5829 — PASS B22 Owner authority: advisory barrier proved a real grant revocation commit; native Buyer scope remains authorized by protected Owner, not an obsolete self-grant
- store-ui.exec.ts:5874 — PASS B22 real Mercur validate: protected Owner still authorized after self-grant revoke, but Store Buyer Organization block denies native checkout with zero OrderGroup/Order/payment; unblock restores L
- store-ui.exec.ts:5975 — PASS B22 Chrome: explicit buyer.purchase remains mandatory for Alpha Member; cross-Organization, forged actor and revoked Member denied; protected Owner independent
- store-ui.exec.ts:5980 — PASS B22 Chrome: Owner grants and revokes Alpha Member buyer.purchase with real audit/outbox, idempotent replay; independent protected Owner authority creates no self-grant
- store-ui.exec.ts:6139 — PASS B22 Chrome: Owner grants active Member scoped products.edit, retry idempotent, foreign Member/staff 403, Owner revokes with PG16 audit/outbox
- store-ui.exec.ts:6168 — PASS B22 Chrome/HTTP/PG16: Owner revokes legacy Admin products.edit through existing API without restoring Admin grants
- store-ui.exec.ts:6292 — PASS B22 Owner member-permission policy: protected Owner grant/list 200 despite legacy setting; revoke 200 with audit/outbox
- store-ui.exec.ts:6430 — PASS B22 protected Owner mutation negatives: role-only Owner HTTP 403 on membership role-change and invitation revoke; membership/invitation states and canonical audit/outbox unchanged
- store-ui.exec.ts:6449 — PASS B22 protected Owner management: active role-only Owner 403 membership/invitation/audit/Store reads, invitation create and membership revoke; no invitations, membership or audit/outbox writes
- store-ui.exec.ts:6450 — PASS B22 CR-03 real Chrome/HTTP/PG16: active unprotected Owner 403 for grants and listings; service denies block and revoke, zero audit/outbox writes
- store-ui.exec.ts:6535 — PASS B22 protected Owner management: real pending invitation HTTP 403 for role-only Owner with no DB/audit mutation; same invitation HTTPS 200 revoked by protected Owner with single audit/outbox
- store-ui.exec.ts:6536 — PASS B22 Owner role policy: fixed invitation.manage keeps Owner HTTPS list200; protected Owner revokes with audit/outbox
- store-ui.exec.ts:6609 — PASS B22 explicit permission: protected Owner reads 200; role-only Admin private reads, role edit and invitation create 403; no PG16 writes
- store-ui.exec.ts:6629 — PASS B22 Owner role policy: fixed membership.list keeps Owner HTTPS GET200; Admin403; PG16 data unchanged
- store-ui.exec.ts:6666 — PASS B22 Owner role policy: fixed products.edit keeps approved Store visible via HTTP with legacy setting; no product intent write
- store-ui.exec.ts:6791 — PASS B22 native reconciliation confirmed: real Mercur draft already committed, Foundation reserved, authenticated Chrome repair with canonical audit/outbox and zero duplicate products; absent native record stays reserved
- store-ui.exec.ts:6817 — PASS B22 Chrome: protected Owner native draft without self grant, PG16 product_seller/audit/outbox, exact replay no duplicate, conflicting key/foreign Member denied
- store-ui.exec.ts:6994 — PASS B22 Chrome: native Store member connection via Owner UI persisted one SellerMember and one canonical audit; replay unchanged
- store-ui.exec.ts:7063 — PASS B22 Chrome: denied native Member/Store UI stays visible without product submit; verified association enables product form
- store-ui.exec.ts:7174 — PASS B22 Chrome: real native Member product INSERT and Owner products.edit revoke serialized on PG16; committed product/audit predates revoke; next Member HTTP 403 and zero new product
- store-ui.exec.ts:7366 — PASS B22 Chrome/HTTP/PG16: native Mercur Seller creation holds company policy SHARE lock, concurrent platform disable waits then commits, single audit/outbox and two Owner notices; later creation403; pending Seller preserved on reopen
- store-ui.exec.ts:7367 — PASS B22 Chrome: native Seller creation serialized before denied protected Owner removal; Seller pending, Owner remains active, no unauthorized membership audit
- store-ui.exec.ts:7435 — PASS B22 Chrome: Seller context UI includes selected Organization and authorized native Seller; missing-Organization HTTP 400 retained
- store-ui.exec.ts:7649 — PASS B22 Chrome: observer concealed stale Organization UI; same session explicitly locked over CSRF-protected HTTP, fresh Chrome reload lands on the canonical lock screen (never the credential form)
- store-ui.exec.ts:7667 — PASS B22 Chrome: native pending Seller on page 2 approved, newer Owner Store separately approved, 30 older non-native records fail closed
- store-ui.exec.ts:7668 — PASS B22 Chrome: two Person browsers, platform staff-approved native Seller, Owner sees only approved Store; revoked staff denied
- store-ui.exec.ts:7669 — PASS B22 Chrome: Owner Store application creates pending native Seller and direct Organization link, replay deduped and foreign Organization denied
- store-ui.exec.ts:7670 — PASS B22 Chrome: native suspension hides only affected Store; unrelated Organization unaffected; approved Store reopens through native workflow
- store-ui.exec.ts:7671 — PASS B22 Chrome: native OPEN Seller with no approved_at remains hidden despite platform association and Member link
- store-ui.exec.ts:7672 — PASS B22 Chrome: locked personal session clears Store UI, old opaque cookie rejected and PG16 session locked (unlockable, not revoked)
- store-ui.exec.ts:7673 — PASS B22 Chrome: real MFA and dual-proof Member link with two Organization scopes; approved synthetic Store fixtures read and revoked access denied
- store-ui.exec.ts:8177 — PASS B22 Chrome: MFA session differential, real revoked Staff A cookie ordinary/observer Organization GET403; distinct active-current post-recovery Chrome cookie ordinary/observer GET200, CDP requestId correlated and PG16 verified; no secrets logged
- store-ui.exec.ts:8496 — PASS B22 Store price group F-01/F-02: suspended/de-approved Seller and suspended Buyer GET403; real first-party Member unlink between native HTTP scope and Foundation write denies grant403, zero group/audit mutation
- store-ui.exec.ts:8868 — PASS B22 Chrome: primary Customer native MFA Person session and explicit Staff grant changed company policy through HTTPS, CSRF denied, two canonical Customer audit/outboxes and Owner-only notices; foreign audit denied, revoked task 403
- store-ui.exec.ts:8923 — PASS B22 PG16: duplicate activity direct SQL 23514; original private draft unchanged
- store-ui.exec.ts:9107 — PASS B22 Chrome: declared activities and primary activity saved in PG16; foreign and invalid primary denied; reload restores selection
- store-ui.exec.ts:9123 — PASS B22 Chrome: Person private Organization draft reload; version-2 reappears in list; Taslağı düzenle opens populated form; zero new draft/Organization/Owner/audit write
- store-ui.exec.ts:9125 — PASS B22 Chrome: Person private Organization draft save/edit, foreign/unauthenticated/CSRF/replay denies, PG16 audit without Organization or Owner
- store-ui.exec.ts:9189 — PASS B22 PG16/Chrome: legacy-shaped empty activity draft []/NULL, private GET and visible edit persist same id/person to v2; no Organization/Owner
- store-ui.exec.ts:9244 — PASS B22 Chrome: delayed real draft POST locks selection/form; no stale-value rewrite or silent version overwrite
- store-ui.exec.ts:9295 — PASS B22 Chrome: 103 private drafts across keyset pages; oldest opened via visible button; foreign Person empty; no Organization/Owner
- store-ui.exec.ts:9358 — PASS B22 Chrome: private applicant withdraws draft; foreign/CSRF/stale/replay denied; persisted audit, no Organization/Owner
- store-ui.exec.ts:9773 — PASS B22 Chrome: delayed reviewer response after pagehide cannot repopulate private application DOM
- store-ui.exec.ts:9809 — PASS B22 Chrome/HTTP/PG16: upload scans once and same-signature private preview remains unchanged
- store-ui.exec.ts:9870 — PASS B22 Chrome/HTTP/PG16: scanned PNG preview loaded and reviewer approval UI gated
- store-ui.exec.ts:9885 — PASS B22 Chrome/HTTP/PG16: full two-page PDF preview, approval disabled until final page scrolled
- store-ui.exec.ts:9933 — PASS B22 Chrome/HTTP/PG16: changed signature triggers genuine re-scan; unchanged reuse; damaged PNG regenerated
- store-ui.exec.ts:9937 — PASS B22 Chrome/HTTP/PG16: staff unscanned document denied, applicant original retained, foreign denied
- store-ui.exec.ts:10153 — PASS B22 Chrome/HTTP/PG16: corrected tax certificate resubmission required new upload; two versions retained; withdrawn approval denied
- store-ui.exec.ts:10395 — PASS B22 Chrome/HTTP/PG16: PNG drag drop requires visible upload, private hash persisted, multi-drop denied, withdrawn without Organization
- store-ui.exec.ts:10476 — PASS B22 Chrome/HTTP/PG16: details-only edit preserves scanned document, submit UI and one private revision
- store-ui.exec.ts:10523 — PASS B22 Chrome/HTTP/PG16: page-1 safe document preview still works after page-2 pagination
- store-ui.exec.ts:10597 — PASS B22 Chrome/HTTP/PG16: stale staff reject HTTP409 shows visible conflict and never overwrites withdrawn application
- store-ui.exec.ts:10611 — PASS B22 Chrome/HTTP/PG16: staff starts in_review, applicant sees stage and withdraws; forged and replayed decisions denied, audit preserved
- store-ui.exec.ts:10688 — PASS B22 Chrome/HTTP/PG16: staff UI approve button provisions organization with audit/outbox and protected Owner
- store-ui.exec.ts:10873 — PASS B22 Chrome/HTTP/PG16: staff self-review denied on real routes (preview and decision), applicant decision notifications visible with read persistence, processed tab lists decided applications
- store-ui.exec.ts:10905 — PASS B22 Chrome/HTTP/PG16: staff UI correction and reject buttons persist audited decisions; anonymous, wrong-task, CSRF-less and revoked-grant attempts denied
- store-ui.exec.ts:10914 — PASS B22 Chrome/HTTP/PG16: reviewer 101 submitted queue pages, unauthorized denied, stale view cleared
- store-ui.exec.ts:10919 — PASS B22 Chrome/HTTP/PG16: individual business PNG two retained versions, independent staff approval, one Person two protected Owner Organizations, foreign denied
- store-ui.exec.ts:10934 — PASS B22 Chrome/HTTP/PG16: 10 MiB tax cert upload, 10 MiB+1 rejection, private download, corrupt-file submit denial, duplicate-tax confidential flag, staff correction, applicant withdrawal, staff approval/protected Owner
- store-ui.exec.ts:10980 — PASS B22 Chrome: primary Customer protected in UI, no unlink control, forged unlink403 and unchanged PG16 login/proof/audit
- store-ui.exec.ts:11001 — PASS B22 Chrome: first Person signup HTTPS/PG16, mandatory mobile400, native Customer to one Person, persistent private self-read, no Organization/Staff grant, safe retry and audit privacy
- store-ui.exec.ts:11054 — PASS B22 real PG16: post-primary-proof forced audit failure rolls back six Foundation tables
- store-ui.exec.ts:11186 — PASS B22 Chrome: distinct real TLS client IPs share login/signup budget per source only; 61st login 429, forged headers ignored, independent source 401/409, no Person mutation

## 4. Gerçek bağımlılık düğümleri

### 4.1 Tek Chrome suite / ortak fixture

store-ui.exec.ts tek bir Medusa container'ı, tek bir PostgreSQL child DB'si, birden fazla gerçek Chrome oturumu ve paylaşılan task-owned Person/Organization/Store/Customer/Seller/Offer/Cart nesneleri etrafında inşa edilmiştir. Birçok senaryo, bir önceki bölümde yaratılan actor veya native nesnenin durumuna dayanır. Bu yüzden satır aralıklarını mekanik kesmek veya Buyer ve Seller'ı mevcut fixture'ı paylaşmadan ayırmak doğru değildir.

İlk ayrıştırma öncesi #867 kapsamında:
- suite başına açık fixture contract ve owner/consumer dependency graph;
- tekil random DB/actor namespace, cleanup ve process ownership;
- her shard için ayrı PG16, Redis, Chrome profile, TLS cert, port ve temp/evidence dizini;
- ortak container/actor state bağımlılığından bağımsız yeni runner bootstrap'i;
- seed fixture verisinin sadece test verisi olduğuna dair sentinel/DB guard;
- fixture idempotence, teardown ve fail-closed cleanup testleri
gereklidir.

### 4.2 Redis Cart crash recovery

store-ui.exec.ts:5617 satırında runB22NativeRedisCartCrashRecovery(...) çağrılır. Uygulama store-commerce-multiorg.accept.ts:685+ içindedir. Bu test:
- task-owned gerçek Mercur Cart'ını kullanır;
- yetkili Buyer L ve gerçek Redis Cart lock elde edildikten sonra, OrderGroup INSERT öncesi workflow'u durdurur;
- yalnızca kendi child process group'unu sonlandırır;
- aynı Cart için native lock denial ve recovery doğrulaması yapar;
- gerçek Mercur 2.4.0 Redis Cart lock TTL'si **120 saniye** olduğu için **124 saniye** bekler;
- recovery child'ında gerçek native workflow'u tekrar çalıştırıp tek OrderGroup/Order ve sıfır payment assertion'larını doğrular.

**Yapılmaması gerekenler:** Redis key'ini elle silmek, TTL/lease süresini kısaltmak, timer/clock'u ileri almak, native workflow'u mock'lamak veya bu testi yalnızca Redis lock probe'a indirgemek. Bu test mevcut Chrome run içinde olduğundan bağımsız job'a alınması büyük olasılıkla kritikal yolu azaltır; fakat bağımsız job kendi Customer/Buyer/Offer/Cart/PG16/Redis fixture'ını üretmelidir. Upstream Mercur #464 konusu ayrı kalır; bu iş upstream bug'ı çözüldü iddiası içermez.

### 4.3 Audit outbox / native worker recovery

Harness foundation-medusa-cli.pg16.test.ts:773+ civarında Chrome aşamasından sonra audit-worker.exec.ts çalıştırır. Audit helper:
- gerçek outbox claim/ACK state ve PostgreSQL clock kullanır;
- test-only child, claim transaction sonrasında SIGKILL ile crash edilir;
- lease'in **60 saniye** doğal olarak dolmasını PG clock üzerinden izler (polling bütçesi 85 saniye);
- yeni token ve ikinci attempt ile tekrar claim/ACK/idempotence kanıtı verir;
- başka case için worker child'ını native Medusa worker mode'da açar ve normal cron dispatch'i **115 saniyeye kadar** izler;
- sadece kendisinin başlattığı worker process group'unu kapatır.

**Yapılmaması gerekenler:** lease süresini kısaltmak, timestamp/clock'u ileri taşımak, ACK kaydını doğrudan delivered yaparak recovery taklidi, cron fonksiyonunu doğrudan çağırıp native worker iddiası veya test process ownership dışına çıkmak. Bağımsız job, kendi PG16 DB/fixture ve native Medusa worker ortamıyla bu kanıtları tekrar üretmelidir.

## 5. Provenance, required check ve fail-closed koşulları

Mevcut quality/ci/produce-provenance.mjs tek b22-browser-core producer tanımlar:
- artifact: b22-core-provenance
- workflow job adı: B22 Chrome Core — Store, Buyer, Seller & ClamAV
- log: b22-core.log
- test manifest içinde zorunlu line-start marker listesi (dokuz ayrı marker).

Mevcut quality/ci/acceptance-gate.mjs:
- REQUIRED_READY_JOBS içinde b22-browser-core ve b22-browser-admin-vehicle-verify zorunlu.
- İki producer da JOB_TO_PLANNER_KEY.b22_browser eşlemesine bağlı.
- Aggregate required check'in gerçek adı: B22 browser acceptance and document scanner — Chrome and ClamAV.

Mevcut quality/ci/ci-impact-plan.mjs, b22_browser kararını REUSABLE_JOB_KEYS dışında tutar; yorumlarında aggregate check'in green olmasının producer'ların gerçekten çalıştığını kanıtlamadığı ve B22 reuse'un kapalı tutulduğu belirtilir.

Yeni shard'lar geldiğinde:
1. Her shard kendi producer artifact'ına, exact job name/ID ve marker manifestine sahip olmalı.
2. Manifestler exact PR head/base/merge ref, workflow ID/path, run ID/attempt, job ID, log hash ve evidence hash'e bağlanmalı.
3. Her shard gerçekten success/completed ve required marker manifestiyle doğrulanmalı.
4. Tek bir shard yeşil olduğu için aggregate green olmamalı; eksik, skipped, cancelled, duplicate, stale veya mismatched provenance FAIL/BLOCKED sayılmalı.
5. Mevcut tek B22 required check context'i korunmalı; gerekirse aggregate/facade job tüm shard sonuçlarının ve artifact'ların doğrulanmasından sonra tek success üretmeli.
6. B22 REUSED davranışı bu iş kapsamında etkinleştirilmemeli.

## 6. Önerilen iş sırası ve karar kapıları

| Sıra | Issue | Çıktı | Kapı |
|---:|---|---|---|
| 1 | #866 | Baseline, tüm marker envanteri, kaynak/dependency haritası, timing instrumentation tasarımı | Paket sınırları bağımlılık grafiğiyle kanıtlanmadan test taşıma yok |
| 2 | #867 | Her shard için izole fixture ve ortak Medusa/Chrome bootstrap | Her fixture kendi disposable PG16/Redis/profile/TLS/ports/processes sahipliğini kanıtlamalı |
| 3 | #868 | Organization & Store Administration paketi | Gerçek Chrome/HTTPS/PG16 assertion + marker kapsam eşlemesi |
| 4 | #869 | Buyer & Seller Commerce paketi birlikte | Native Buyer→Offer→Cart→OrderGroup→Order ilişkileri ve Seller başına attribution korunmalı |
| 5 | #870 | Store/Seller Lifecycle & Cross-Role paketi | Owner/Staff/Member/session/Store state, lock yarışları ve audit/outbox korunmalı |
| 6 | #871 | Redis recovery bağımsız job | 120s TTL natural recovery ve one-order/no-payment doğrulaması |
| 7 | #872 | Audit recovery bağımsız job | 60s PG lease, lost ACK, SIGKILL ve native scheduler/cron aynı gerçek sınırlarla |
| 8 | #873 | Workflow orchestration, shard producers, composite provenance/fail-closed gate | Hiçbir shard tek başına B22 aggregate PASS oluşturamaz |
| 9 | #874 | Benchmark, kapsam uzlaştırma, nihai kabul | En az üç tam başarılı koşu; kapsamda marker/assertion kaybı yok; kritikal yol kıyaslaması |

### Öncelik ve yürütme yaklaşımı

Başlangıçta suite içi phase timing eklenmeli; daha sonra ortak bootstrap fixture'a alınmalı. Buyer ve Seller senaryoları aynı native commerce graph içinde kalmalı. Redis ve Audit recovery bağımsız job'ları doğaları gereği gerçek bekleme sürelerine sahip oldukları için Chrome kritikal yolundan önce çıkarılabilir. Store Admin / Buyer-Seller / Lifecycle shard'ları ancak fixture graph'ı kurulduktan sonra ayrılmalıdır.

## 7. Güvenlik ve kapsam korumaları

- Yalnızca task-owned CI verisi ve disposable PostgreSQL 16 / Redis kullanılacak.
- Gerçek payment provider, parasal tahsilat/refund, gerçek müşteri/şirket verisi, production database, deploy veya release işlemi yok.
- Gerçek Chrome/HTTPS, native Medusa/Mercur, PG16, Redis ve ClamAV davranışları korunacak; mock veya skip ile yeşil CI üretilmeyecek.
- Redis 120s TTL ve audit 60s lease kısaltılmayacak veya saat manipülasyonu yapılmayacak.
- Upstream Medusa/Mercur paketleri ve #464 upstream issue bu kapsamda değiştirilmeyecek.
- Runner'lar ücretsiz GitHub-hosted olacak; ücretli servis/tool/runner eklenmeyecek.
- Branch protection, ruleset, secrets, deploy settings ve AGENTS.md değiştirilmeyecek.
- Mevcut B22 required check context'i silinmeyecek veya farklı adla sessizce değiştirilmeyecek.

## 8. #866 için açık kalanlar

- [x] Source test runner'a sanitized PASS-marker timing ölçümü ekle (her B22 marker için elapsed/since-previous delta; CI sonucu henüz bekleniyor).
- [x] Ölçüm verisini producer provenance içine ekle; schema/sequence/monotonicity/exit summary doğrulaması fail-closed (gerçek CI manifesti henüz gözlenmedi).
- [ ] Suite marker'larını semantik scenario manifesti ile eşle; line number değişse de marker identity kararlı olsun.
- [ ] Baseline en az üç tekrarlanabilir yeni ölçümle doğrula; her run aynı source SHA, toolchain ve workflow context'ine bağlı olsun.
- [ ] Store Admin / Commerce / Lifecycle gerçek test dependency graph'ını tamamla.
- [ ] Issue #867 fixture split başlamadan önce no-cross-shard-state/teardown doğrulaması ekle.

**Mevcut sonuç:** Tarihsel B22 Chrome/job baseline doğrulandı ve 113 source PASS marker envanteri çıkarıldı. Runner timing instrumentation, producer parsing/validation ve workflow zorunluluğu bu branch'e eklendi; fakat yeni branch CI koşusu henüz bu ölçüm manifestini üretip doğrulamadı. Bağımsız shard fixture'ları, semantik scenario→suite dependency map'i ve üç tekrarlı yeni CI ölçümü açık kalıyor. #866 kapatılmamalıdır.


## Başarılı optimized timing run — 17 Aralık 2026

[Run #50115345430 timing/provenance raporu](b22-scenario-timing-run-50115345430.md): 231 runtime timing event'i, child harness 22:24.180, tam B22 Chrome/Medusa step 22:40.106 ve audit recovery ayrı PG16 job olarak PASS. Önceki dört başarılı run Chrome step ortalaması 24:51.25 olduğundan bu tek gözlem yaklaşık 2:11.1 (%8.8) daha kısa. Tek run tekrarlanabilirlik kanıtı değildir; #866/#874 açık kalır.
