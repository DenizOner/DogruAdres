# B22 Chrome Core — first measured scenario timing run

- Date: 2026-12-17
- Repository: DenizOner/DogruAdres
- Workflow run: [50063161546](https://github.com/DenizOner/DogruAdres/actions/runs/50063161546)
- Job ID: `154342093869`
- Head SHA: `adf9094ad1a79eeb0115f4bae95d1506b372828e`
- Artifact: `b22-core-provenance` (ID `17124576152`, 36,181 bytes, retained)
- Timing schema: `B22-SCENARIO-TIMING-v1`
- Observed events: **232**
- Harness summary: `{"version":1,"markerCount":232,"durationMs":1322810,"exitCode":0,"exitSignal":null}`

## Result

The full Chrome child took 22.02 minutes from the first timing origin to its final PASS marker. The final timing summary was 22.05 minutes, including the tail from the last marker to process exit. This is not the whole B22 job duration and is not yet a parallelized comparison.

The first marker was at 46.550s, which means the harness had already performed its pre-marker setup and earlier child execution. Timing intervals are monotonic deltas between consecutive source-authored PASS boundaries; they are not isolated single-test wall times when a preceding phase spans multiple actions.

## Largest observed marker intervals

| Marker # | Since prior marker | Cumulative elapsed | PASS marker |
|---:|---:|---:|---|
| 126 | 140.703 s | 816.966 s | PASS B22 Redis native Cart crash recovery: authorized zero-value Cart blocked before OrderGroup INSERT, independent live lock denied, process group terminated, real 120s TTL recovery, one OrderGroup/Order, unchanged Buyer, zero payment |
| 23 | 68.924 s | 265.459 s | PASS B22 Chrome: same-name active Members with distinct canonical mobiles on pages 1 and 4: Owner revokes only selected page-4 member, other grant remains; exactly one revoke audit/outbox, zero Seller |
| 194 | 65.152 s | 1149.587 s | PASS B22 Store price group F-01/F-02: suspended/de-approved Seller and suspended Buyer GET403; real first-party Member unlink between native HTTP scope and Foundation write denies grant403, zero group/audit mutation |
| 142 | 46.918 s | 922.656 s | PASS B22 Chrome/HTTPS/PG16: 720-hour Staff preflight false/true, pending first appeal and SMTP admin exception; permanent finalizer denied |
| 1 | 46.550 s | 46.550 s | PASS B22 Chrome: M0 canonical Person private mobile GET, real UI save and PG16 readback, audit/outbox privacy, foreign query400, CSRF403, stale409, no duplicate mutation |
| 193 | 39.144 s | 1084.435 s | PASS B22 Chrome: MFA session differential, real revoked Staff A cookie ordinary/observer Organization GET403; distinct active-current post-recovery Chrome cookie ordinary/observer GET200, CDP requestId correlated and PG16 verified; no secrets logged |
| 107 | 38.979 s | 613.200 s | PASS B22 Chrome/HTTPS/PG16: two independent strong Staff Persons race same first Store name-right transfer on observed PG advisory lock; HTTP201+409, one transfer/audit/outbox, replay200, both native Seller IDs unchanged |
| 125 | 36.346 s | 676.263 s | PASS B22 official Redis provider: independent process exit, live-lock denial, automatic TTL recovery; native Mercur Cart checkout NOT TESTED on Redis |
| 205 | 35.565 s | 1258.862 s | PASS B22 Chrome: delayed reviewer response after pagehide cannot repopulate private application DOM |
| 195 | 33.289 s | 1182.876 s | PASS B22 Chrome: OrderGroup history HTTPS/PG16 unrelated verified native Customer denied foreign Buyer OrderGroup 403, generic body, no audit writes |
| 184 | 32.462 s | 1039.759 s | PASS B22 Chrome+HTTP+PG16 E2E: full Vehicle, Rehber-Vehicle, multi-item Manual Quote lifecycle, PDF/JPG export, archived read-only & negative paths verified |
| 99 | 32.230 s | 543.496 s | PASS B22 isolated Next.js/native Mercur HTTP/PG16: ingress 401 preserved; old handle 404 no redirect; new handle 200 same Seller ID |
| 11 | 32.064 s | 103.695 s | PASS B22 Chrome: Platform notification settings real keyboard activation, separate personal HTTPS document and authorized preference GET, target focus |
| 135 | 30.600 s | 862.962 s | PASS B22 Chrome/HTTPS/PG16: Owner A real private closing GET, split document pagehide and real logout clear old reason and synthetic email-result DOM; Person B real password+MFA login sees no private text and Gamma GET403; Owner A fresh login re-reads authorized reason |
| 226 | 30.457 s | 1319.927 s | PASS B22 Chrome: B22-02 revoked Beta Organization HTTP403, both Store IDs/names absent |

### Interpretation

- Redis native Cart crash/recovery is the largest interval at 140.703s. It intentionally includes the real 120s lock TTL and natural 124s recovery wait; do not shorten it or fake the recovery.
- The next largest observed intervals are cross-page Member revoke (68.924s), the Store price-group suspended/de-approved Seller/Buyer authorization case (65.152s), and the Staff appeal preflight/review flow (46.918s).
- This data supports prioritizing Redis recovery as a separate job after isolated fixture work; the Member and price-group flows are candidates for semantic grouping with their shared Organization/Store/Buyer actors, not arbitrary line-based splitting.
- A long interval is only a prioritization signal. It does not prove an independent shard boundary; shared DB/actor dependencies must still be satisfied.

## Complete ordered timing event ledger

All 232 marker identities are retained verbatim, together with measured delta and cumulative elapsed time. Source files may change line numbers; the marker strings are the run-specific evidence identity.

| # | Since prior marker (ms) | Cumulative elapsed (s) | PASS marker |
|---:|---:|---:|---|
| 1 | 46550 | 46.550 | PASS B22 Chrome: M0 canonical Person private mobile GET, real UI save and PG16 readback, audit/outbox privacy, foreign query400, CSRF403, stale409, no duplicate mutation |
| 2 | 344 | 46.894 | PASS B22 PG16: concurrent Person session creation and mobile POST obey Person-first lock; one no-op write, no deadlock |
| 3 | 14 | 46.908 | PASS B22 Chrome: no personal launcher; old GET/POST 403, historic preference rows untouched |
| 4 | 98 | 47.006 | PASS B22 native Mercur product workflow: draft persisted, only selected Seller linked; no visitor writer/permission claim |
| 5 | 4032 | 51.038 | PASS B22 Chrome: Organization notification settings real keyboard activation, separate personal HTTPS document and authorized preference GET, target focus |
| 6 | 4747 | 55.785 | PASS B22 Chrome/HTTPS/PG16: verified Owner initial Store applications GET simulated 503 and malformed response each recover by refresh; actual authorized HTTPS GET, no Store draft/Seller/audit writes |
| 7 | 10143 | 65.928 | PASS B22 Chrome: Owner Store draft saved, edited, reloaded with version and audit/outbox; stale409, CSRF403, foreign403; zero native Seller applications |
| 8 | 274 | 66.202 | PASS B22 Chrome/PG16: concurrent Store draft GET and Person mobile POST both wait Person-first, epoch NOWAIT free, HTTPS200 each, one private audit/outbox, draft unchanged |
| 9 | 5233 | 71.435 | PASS B22 PG16/Chrome: invisible Store names HTTP400; zero application, native Seller, audit/outbox effects |
| 10 | 196 | 71.631 | PASS B22 PG16/Chrome: global normalized Store name claim; case/NFKC/native legacy conflicts409, no second application or Seller |
| 11 | 32064 | 103.695 | PASS B22 Chrome: Platform notification settings real keyboard activation, separate personal HTTPS document and authorized preference GET, target focus |
| 12 | 11071 | 114.766 | PASS B22 Chrome: paused company Store draft remains editable but native Owner submit is denied |
| 13 | 18300 | 133.066 | PASS B22 Chrome: delayed native A draft reply cannot corrupt new B version; B durable update with browser-only malformed 200 remains uncertain, duplicate blocked, two private drafts, no Seller created |
| 14 | 6625 | 139.691 | PASS B22 Chrome: native successful Store draft POST with parseable mismatched 200 JSON remains uncertain; single persistent B v3, one audit/outbox, no duplicate request or Seller application |
| 15 | 11924 | 151.615 | PASS B22 Chrome/HTTPS/PG16: revoked Store ownership preserves historical application but hides live Seller status and private rejection reason in Owner HTTP and UI; no new audit |
| 16 | 1588 | 153.203 | PASS B22 real PG16: 51 unrelated audited Store associations do not hide bounded historical Seller proof; revoked candidate denied; global guard retained and fixture rolled back |
| 17 | 0 | 153.203 | PASS B22 Chrome/PG16: protected platform Staff reasoned pending Seller rejection during company pause, native terminated without approval, private Owner status and redacted notice, one audit/outbox, Owner/CSRF/short reason/replay denied |
| 18 | 10558 | 163.761 | PASS B22 Chrome/HTTP/PG16: platform company Store application pause/reopen, private Owner 403, CSRF 403, native pending on hold, old Store open, audit/outbox and no auto-approval |
| 19 | 76 | 163.837 | PASS B22 Chrome: real Staff Organization provision HTTP201 and protected Owner persisted, two canonical platform_staff audit/outboxes project safely; CSRF/foreign actor/revoked grant denied |
| 20 | 7616 | 171.453 | PASS B22 Chrome/HTTP/PG16: native Mercur Seller approval holds company policy SHARE lock, concurrent platform disable waits then commits, one audit/outbox and current Owner notice; post-disable Owner application403; existing Store open; policy reopened |
| 21 | 0 | 171.453 | PASS B22 Chrome: Staff grant revoke waits during real native Seller approval; HTTP200 and Seller open before revoke commit, later Staff HTTP403; authoritative origin retained |
| 22 | 25082 | 196.535 | PASS B22 Chrome: Owner grants and revokes private Member Store draft access; separate signed-in Member saves durable Organization draft, cannot submit/grant, revocation blocks stale GET/POST, audit/outbox/notifications retained, zero Seller |
| 23 | 68924 | 265.459 | PASS B22 Chrome: same-name active Members with distinct canonical mobiles on pages 1 and 4: Owner revokes only selected page-4 member, other grant remains; exactly one revoke audit/outbox, zero Seller |
| 24 | 3256 | 268.715 | PASS B22 Chrome: two existing active grants with identical later name across page 1 and 4: no ambiguous individual revoke UI/HTTP/audit, both grants intact, zero Seller |
| 25 | 1 | 268.716 | PASS B22 Chrome: 101 active Members; cross-page identical no-invite names disabled, zero unauthorized grants/audit/outbox, unrelated Organization ignored; last identifiable Member grant/revoke and uncertain POST recovery, audit/outbox, foreign Person 403, invalid cursor 400, zero Seller |
| 26 | 6014 | 274.730 | PASS B22 Chrome/PG16: revoked Member loses draft grant atomically; synthetic same-membership reactivation grants no automatic right; fresh Owner grant and canonical audit/outbox verified |
| 27 | 100 | 274.830 | PASS B22 Chrome: membership non-disclosure active target HTTP403 identical safe body; PG16 membership/canonical audit/audit outbox/security outbox unchanged |
| 28 | 43 | 274.873 | PASS B22 Chrome: membership non-disclosure missing target HTTP403 identical safe body; PG16 membership/canonical audit/audit outbox/security outbox unchanged |
| 29 | 60 | 274.933 | PASS B22 Chrome: membership non-disclosure foreign target HTTP403 identical safe body; PG16 membership/canonical audit/audit outbox/security outbox unchanged |
| 30 | 43 | 274.976 | PASS B22 Chrome: membership non-disclosure revoked target HTTP403 identical safe body; PG16 membership/canonical audit/audit outbox/security outbox unchanged |
| 31 | 7051 | 282.027 | PASS B22 native cart ownership: real Medusa Cart belongs to verified Customer, foreign and missing carts denied, Org not attributed, no payment or checkout |
| 32 | 4903 | 286.930 | PASS B22 second Owner Store: real application and separate platform approval, two audited Org→Store links, native pending denied then approved; no automatic permission |
| 33 | 156 | 287.086 | PASS B22 Mercur 2.4 Store regions: two approved task-only Sellers explicitly linked to native Region; unapproved Seller excluded |
| 34 | 381 | 287.467 | PASS B22 native Store BuyerOrg group PriceList capability: native group+Offer-scoped TRY override selected only for matching Store/group; anonymous, foreign group and second Store kept base price; no Person Customer enrollment |
| 35 | 5152 | 292.619 | PASS B22 Chrome: early authorized HTTPS GET plus repeated Store switches cannot clear a still-pending native grant; PG16 one write/one audit |
| 36 | 323 | 292.942 | PASS B22 Chrome: pending native grant POST A-B-A retains warning and unlocked controls; authorized HTTPS record recheck clears only after PG16 grant and single audit are confirmed |
| 37 | 386 | 293.328 | PASS B22 Chrome: group-picker Store-switch race: pending native HTTPS GET cannot lock new Store controls, previous result remains uncertain, selection resets; original Store works again |
| 38 | 2328 | 295.656 | PASS B22 Chrome: F-01 real idempotent native grant + PG16, delayed 200 after same-Store Buyer edit cannot claim success for new Buyer; exact original-scope read reconciles, no extra audit |
| 39 | 5702 | 301.358 | PASS B22 Chrome: Buyer catalogue native Seller page 1 and back to 0, bounded no-count HTTP and page 5 rejected, private TRY remains scoped, PG16 audit unchanged |
| 40 | 10066 | 311.424 | PASS B22 Chrome: real native HTTPS revoke/PG16 single audit with browser-only synthetic terminal 503; A-B-A warning and authorized subsequent GET recovery, no second write |
| 41 | 1415 | 312.839 | PASS B22 BuyerOrg native private TRY reference: real Chrome/HTTPS/PG16 active Store group grants only 950.25 TRY to Beta, other Store and Buyer base TRY; revoke and Seller suspension hide price, no checkout or audit writes |
| 42 | 1 | 312.840 | PASS B22 audited Store price group: real Owner Chrome grant/revoke, Mercur SellerCustomerGroup link, Buyer Org PG16 audit/outbox, foreign Person/Store/CSRF denied; no checkout |
| 43 | 4951 | 317.791 | PASS B22 Chrome: F-02 native HTTPS/PG16 idempotent revoke, browser-only malformed 200 JSON remains uncertain; same-key POST blocked and authorized GET does not guess settlement; no extra audit |
| 44 | 872 | 318.663 | PASS B22 Chrome/HTTPS/PG16: planned native Seller closure Buyer catalogue before=visible, during=hidden, after=visible, reversed=hidden; unrelated Store visible, original PG16 schedule restored, no audit or checkout |
| 45 | 2300 | 320.963 | PASS B22 Buyer catalogue: real Chrome HTTPS and PG16 two published Mercur Offers under approved Buyer Org, foreign and forged scopes 403/400, no private inventory leakage and no audit writes |
| 46 | 0 | 320.963 | PASS B22 native TRY Offer list price: two seller-scoped Medusa prices on a shared native variant, EUR-only excluded, browser reference display, no checkout |
| 47 | 3544 | 324.507 | PASS B22 Chrome: Buyer Organization Owner follows and unfollows approved Store; foreign/CSRF/replay denied, PG16 v1-v2 and two outboxed audits, no checkout |
| 48 | 1899 | 326.406 | PASS B22 Chrome: active Beta Owner follows Store then unfollows after Seller Organization suspension removes all catalogue rows; selected Buyer-only list, PG16 v2 and two audits/outboxes, no checkout |
| 49 | 243 | 326.649 | PASS B22 suspended Seller Organization: real PG16 legal Owner status hides both approved Offers from active Buyer Beta; reactivation restores, no buyer bypass |
| 50 | 6732 | 333.381 | PASS B22 two platform-approved Stores: each Store's buyer block separately denies whole multi-Store scope; unblock A cannot lift B; both unblocked restores 200, no cart writes |
| 51 | 0 | 333.381 | PASS B22 audited Owner Store Buyer Organization block: two-Store scope 403 if one blocked, idempotent unblock restores 200; no checkout |
| 52 | 471 | 333.852 | PASS B22 PG16: future native Seller approval denies real zero-payment pre-Order hook; no OrderGroup/Cart mutation; approval timestamp restored |
| 53 | 340 | 334.192 | PASS B22 Chrome/HTTPS/PG16: native scheduled Seller closure denies actual zero-payment Cart before OrderGroup, preserves open Cart, and restores exact PG16 bounds; subsequent lawful native Order completes once |
| 54 | 13458 | 347.650 | PASS B22 Chrome/HTTPS/PG16: concurrent full Store-list refresh during committed pending Owner pause preserves second selected Seller and starts zero premature pause GET; uncertain response keeps both actions locked until authorized readback |
| 55 | 1 | 347.651 | PASS B22 Chrome/HTTPS/PG16: Owner refresh during real committed pause POST with HTTP200 response held starts zero premature GET, keeps Store selector and both buttons locked; release gives uncertain, only post-settle authorized GET reopens controls |
| 56 | 0 | 347.651 | PASS B22 Chrome/HTTPS/PG16: actual Owner pause/resume each persisted once but client HTTP200 truncated JSON or mismatched Organization response remained uncertain; both buttons disabled until fresh authorized GET, no replay and two durable audit/outbox |
| 57 | 0 | 347.651 | PASS B22 real Owner temporary pause/resume: Chrome/HTTPS/PG16 UI, same native Seller ID/name and existing Cart, two audit/outbox, CSRF/foreign/replay/platform-suspend denied, two-Store final L blocked then restored; checkout remains closed |
| 58 | 3261 | 350.912 | PASS B22 real Owner pause concurrency/authorization: two HTTPS requests 200+409, one durable pause; revoked Owner and stale strong session denied without writes; resume restores unchanged Seller |
| 59 | 1201 | 352.113 | PASS B22 Chrome/PG16: Store draft and Owner closing GET wait Person-first, epoch NOWAIT free, HTTPS200 each, no draft or closing writes |
| 60 | 1270 | 353.383 | PASS B22 Chrome/HTTPS/PG16: second protected Owner native Medusa verification then own +24h retry, one loopback SMTP 250, first Owner record unchanged, two receipts, replay safe, mailbox delivery unverified |
| 61 | 323 | 353.706 | PASS B22 Chrome/HTTPS/PG16: after second Owner native SMTP 250, first Owner HTTPS/UI keeps own accepted-not-delivered status; unlinked second Owner and foreign Org HTTP403; canonical receipts remain 2, no terminal finalization |
| 62 | 25633 | 379.339 | PASS B22 real closing security: concurrent HTTP 200+409 one commit; revoked Owner/stale session HTTP403 no writes; expired 30-day withdraw HTTP409 no writes; both active Owners read private notices, two receipts each; native Seller unchanged |
| 63 | 0 | 379.339 | PASS B22 real Owner 30-day closing intent/withdraw: Chrome/HTTPS/PG16, exact server deadline, protected Owner notices, whole-Cart L deny then restore, CSRF/foreign/replay denied; native Seller unchanged; irreversible finalization disabled |
| 64 | 256 | 379.595 | PASS B22 native Seller suspension: one Store suspends -> entire two-Store scope 403, native reopen -> 200; no checkout |
| 65 | 0 | 379.595 | PASS B22 real two-Store Offer Cart: native Mercur Offers and Medusa addToCartWorkflow persist 2 separate Seller links; Chrome read-only scope counts 2 with both Store origin links verified and checkout closed |
| 66 | 0 | 379.595 | PASS B22 audited Buyer Organization Cart attribution: real Chrome POST + Foundation PG16 audit/outbox, exact replay, foreign Customer/Organization denied, no Medusa cart mutation or checkout |
| 67 | 1541 | 381.136 | PASS B22 linked Customer profile reload and buyer Organization privacy-safe UI check |
| 68 | 1 | 381.137 | PASS B22 Chrome: native Customer dual-proof, Alpha Member grant and independent Beta Owner eligibility; forged Customer 400, immutable Buyer attribution |
| 69 | 1121 | 382.258 | PASS B22 Chrome/PG16: separate legal Organization Owner cannot reuse Alpha normalized Store name; Gamma original Seller retained |
| 70 | 17574 | 399.832 | PASS B22 Chrome: #365 B22-08 real Alpha HTTPS GET200 delivered after Gamma GET200 and old Alpha JSON/UI continuation settled; hidden private Store controls leak0, browser POST0, audit/outbox unchanged; browser-local JS ordering only |
| 71 | 17 | 399.849 | PASS B22 Chrome: one MFA Owner in two active Organizations, Alpha two Staff-approved Stores plus Gamma one; both scoped 200, revoked/foreign 403 and no IDs/names, forged header 400, durable links/outboxes; original fixture restored |
| 72 | 5475 | 405.324 | PASS B22 Chrome/HTTPS/PG16: suspended Store Owner requests new name, Staff approves unchanged Store ID and suspended status with one audit/outbox, explicit later Staff unsuspend succeeds; Owner/CSRF/forged/replay denied |
| 73 | 27520 | 432.844 | PASS B22 Chrome/HTTPS/PG16: suspended Store Owner requests new name, Staff approves unchanged Store ID and suspended status with one audit/outbox, explicit later Staff unsuspend succeeds; Owner/CSRF/forged/replay denied |
| 74 | 36 | 432.880 | PASS B22 Chrome/HTTPS/PG16: exceptional suspended Seller name-right assigned to approved separate Store; Owner new name and Staff reopen same ID, native/Order untouched before rename, foreign/CSRF/replay denied, audit/outbox and recipient reservation |
| 75 | 133 | 433.013 | PASS B22 Chrome/PG16: simultaneous Alpha/Gamma normalized Store name 201+409; one native Seller, one durable application, Origin/audit/outbox, loser zero side effects |
| 76 | 13608 | 446.621 | PASS B22 Chrome/HTTPS/PG16: two authorized Stores; overlapping refresh dedup, second target and consent preserved, removed target resets name/URL/risk across repeat refresh; manual Store selection restores blank safe form, zero writes |
| 77 | 4013 | 450.634 | PASS B22 Chrome/HTTPS: temporary Store list 503 hides private rename panel, same Owner refresh restores request form from fresh real authorized GET |
| 78 | 434 | 451.068 | PASS B22 Chrome: #286 private Store rename history denied for terminated Seller 403, approved suspended Owner 200, restored open Owner 200, foreign Owner 403 |
| 79 | 0 | 451.068 | PASS B22 Chrome/PG16: Owner Store name+URL change request with explicit risk acknowledgement, one private pending record and audit/outbox; foreign/CSRF/invalid/duplicate denied; native Seller unchanged |
| 80 | 9517 | 460.585 | PASS B22 Chrome/HTTPS: transient staff queue 503 clears private rows, visible retry and fresh authorized GET restores list |
| 81 | 30 | 460.615 | PASS B22 Chrome/PG16: invisible or padded reason HTTP 400, pending request intact, zero rejection audit |
| 82 | 28 | 460.643 | PASS B22 Chrome/PG16: invisible or padded reason HTTP 400, pending request intact, zero rejection audit |
| 83 | 31 | 460.674 | PASS B22 Chrome/PG16: invisible or padded reason HTTP 400, pending request intact, zero rejection audit |
| 84 | 30 | 460.704 | PASS B22 Chrome/PG16: invisible or padded reason HTTP 400, pending request intact, zero rejection audit |
| 85 | 26 | 460.730 | PASS B22 Chrome/PG16: invisible or padded reason HTTP 400, pending request intact, zero rejection audit |
| 86 | 27 | 460.757 | PASS B22 Chrome/PG16: invisible or padded reason HTTP 400, pending request intact, zero rejection audit |
| 87 | 3 | 460.760 | PASS B22 Chrome/PG16: visible Staff form rejects readable-letter + nine invisible padding without changing pending decision |
| 88 | 212 | 460.972 | PASS B22 Chrome/PG16: authorized Store staff sees private pending name-change, rejects with reason using real UI; Owner reads final rejection; foreign Owner/CSRF/replay denied, single audit/outbox and native Seller unchanged |
| 89 | 4090 | 465.062 | PASS B22 Chrome/PG16: simultaneous distinct-id Store rename requests 201+409, one pending PG row and audit/outbox, loser zero effects and native Seller unchanged |
| 90 | 3696 | 468.758 | PASS B22 Chrome: #289 Owner versus Staff rename same PG16 lock, 2 observed advisory waiters, Seller NOWAIT free, HTTP200 Staff and Owner400/409, zero losing writes |
| 91 | 359 | 469.117 | PASS B22 Chrome/HTTPS/PG16: Staff approves native Seller name+handle via real UI; same Store identity, Owner private readback, original name+URL held 30 days, Owner/CSRF/repeat/conflicting reject denied, one durable audit/outbox |
| 92 | 7988 | 477.105 | PASS B22 Chrome/HTTPS/PG16: repeated B name with two lawful approvals reopens same native Seller once using newest proven name+URL; forged newest handle returns 409 and no reactivation audit; Owner denied, Staff HTTP200, replay409 |
| 93 | 4177 | 481.282 | PASS B22 Chrome/HTTPS/PG16: real A-B-C-B-D native Seller rename history, two lawful B approvals, latest name+URL provenance, forged newest handle HTTP409, final Staff HTTP200, unique audits/outbox and Owner private readback; historical timestamp restored |
| 94 | 11045 | 492.327 | PASS B22 Chrome/HTTPS/PG16: Staff safely unsuspends same approved Store via real UI; current name/handle/ID preserved, paused new applications allowed, forged/CSRF/Owner/name-conflict/replay denied, one durable audit/outbox and Owner readback |
| 95 | 643 | 492.970 | PASS B22 Chrome/HTTPS/PG16: unresolved post-native Store reactivation claim blocks prior Staff rename HTTP409 and new Owner rename HTTP409; Owner withdraws old request, no extra rename audit or native Seller change, later reconciliation remains available |
| 96 | 3421 | 496.391 | PASS B22 Chrome/HTTPS/PG16: post-native reactivation audit failure preserves durable claim/outbox, Store open and HTTP503; real Staff UI reconciles with no second native opening, Owner notice persists once, replay denied |
| 97 | 6917 | 503.308 | PASS B22 Chrome/HTTPS/PG16: pre-native crash retains suspended Seller and committed claim/outbox; real Staff UI releases intent with one terminal audit, Owner/CSRF/forgery/replay denied, no blind native retry; new authorized attempt succeeds |
| 98 | 7958 | 511.266 | PASS B22 Chrome/HTTPS/PG16: suspended Store Owner requests new name, Staff approves unchanged Store ID and suspended status with one audit/outbox, explicit later Staff unsuspend succeeds; Owner/CSRF/forged/replay denied |
| 99 | 32230 | 543.496 | PASS B22 isolated Next.js/native Mercur HTTP/PG16: ingress 401 preserved; old handle 404 no redirect; new handle 200 same Seller ID |
| 100 | 6655 | 550.151 | PASS B22 Chrome/PG16: requesting Owner withdraws pending Store rename via real UI; foreign/CSRF/forgery/replay and Staff approval denied, native Seller unchanged, one audit/outbox |
| 101 | 12981 | 563.132 | PASS B22 Chrome/HTTPS/PG16: in-flight rename claim Owner+Staff read, safe disabled UI, POST409, no new decision audit; synthetic PG status restored |
| 102 | 11089 | 574.221 | PASS B22 Chrome/HTTPS/PG16: assigned recipient B reopens same native Seller before source A 30-day hold expires, Staff HTTP200, Owner403, replay409; missing transfer outbox HTTP409 review-only with zero audit; one claim+completion outbox and Owner receipt |
| 103 | 0 | 574.221 | PASS B22 Chrome/HTTPS/PG16: completed native source OrderGroup/Order IDs, Order-Cart FK, source Seller/Offer and immutable Buyer attribution unchanged across A→B transfer, A same-ID recovery and B name adoption; zero payment |
| 104 | 0 | 574.221 | PASS B22 Chrome/HTTPS/PG16: pre-existing native two-Seller Cart identity, Customer, line/Offer/Seller links and immutable Buyer attribution unchanged across A→B name right assignment, A same-ID recovery and B native adoption; historical Orders NOT TESTED |
| 105 | 0 | 574.221 | PASS B22 Chrome/HTTPS/PG16: recipient B native name and URL adopted after source A vacates, historical 30-day hold retained, unrelated Store C HTTP409 before/after, Staff approval and audit/outbox durable |
| 106 | 0 | 574.221 | PASS B22 Chrome/HTTPS/PG16: transferred old name remains reserved for B after source hold day 30, C HTTPS409 without request/audit, original timestamp restored, B native adoption succeeds |
| 107 | 38979 | 613.200 | PASS B22 Chrome/HTTPS/PG16: two independent strong Staff Persons race same first Store name-right transfer on observed PG advisory lock; HTTP201+409, one transfer/audit/outbox, replay200, both native Seller IDs unchanged |
| 108 | 14858 | 628.058 | PASS B22 Chrome/HTTPS/PG16: distinct Stores/different names same proposed handle, two observed shared URL lock waiters; one approving claim and one HTTP409, native suppressed on winner, no native Seller/audit change, Owner task requests withdrawn |
| 109 | 3727 | 631.785 | PASS B22 Mercur native split-order POST ingress: real Buyer/Owner/forged *** zero OrderGroups, unchanged two-item Cart; no payment or checkout writer |
| 110 | 75 | 631.860 | PASS B22 Chrome: native private HTTP and signed-in HTTPS payment callbacks return 403; Cart open, zero OrderGroup and payment links; no provider/capture |
| 111 | 1316 | 633.176 | PASS B22 Alpha/Gamma separate legal Seller Organizations and Beta legal Buyer: two native Offers/Cart, two platform-approved Owner-origin links, wrong issuer 403, each Store block denies full scope, cross-Buyer isolation, independent unblock and audit history, checkout closed |
| 112 | 418 | 633.594 | PASS B22 Owner role policy: fixed buyer.purchase keeps eligible HTTPS and PG16 checkout L despite legacy setting; zero OrderGroup |
| 113 | 0 | 633.594 | PASS B22 pre-revocation control: real Customer + immutable Beta Cart attribution + approved Gamma Store + active buyer.purchase passes Foundation L; zero-value Cart remains open |
| 114 | 242 | 633.836 | PASS B22 real Mercur validate: real Chrome Gamma Store Buyer block denies attributed Beta Cart before OrderGroup/Order/payment writes; unblock restores L without completing Cart |
| 115 | 502 | 634.338 | PASS B22 Chrome: authorized zero-value native Mercur split-order persisted one OrderGroup/Order and completed Cart with immutable Beta attribution; no payment or visitor checkout |
| 116 | 1427 | 635.765 | PASS B22 Chrome: OrderGroup history HTTPS/PG16 verified Buyer reads own zero-value completed OrderGroup, keyboard Space and accessible label/status render private minimal items; no audit writes |
| 117 | 90 | 635.855 | PASS B22 Chrome: historical OrderGroup revoked Buyer cookie HTTP403 generic response, audit/outbox unchanged; isolated session restored and own order HTTP200 |
| 118 | 693 | 636.548 | PASS B22 real PG16 native per-Order liability graph: returns, fulfilments, transactions and payment/refunds readable via verified Seller-bound Orders, shared Group cannot transfer liability; zero-value fixture is NOT financial or legal clearance |
| 119 | 6 | 636.554 | PASS B22 real PG16 native multi-Seller OrderGroup: two Seller-bound Orders share one Group; seller_id group filters include foreign Order, exact native per-Order attribution verified, no payment or finance clearance |
| 120 | 600 | 637.154 | PASS B22 native payment simulation: system provider authorized before L/order; native Mercur persisted single OrderGroup/Order; only then system capture recorded; no external payment, callback or visitor checkout |
| 121 | 112 | 637.266 | PASS B22 native completed Cart retry: second Mercur split-order invocation denied; original OrderGroup/Order and single system-provider capture unchanged |
| 122 | 581 | 637.847 | PASS B22 native payment denial: pre-authorized system-provider Cart blocked by real Store Owner before L; Mercur rejected with zero OrderGroup/Order/capture and preserved immutable Buyer attribution |
| 123 | 702 | 638.549 | PASS B22 post-L cutoff: native OrderGroup INSERT waited after validate L, real Chrome Store block committed during wait; checkout persisted one OrderGroup/Order with unchanged Buyer and zero payment; later L denied |
| 124 | 1368 | 639.917 | PASS B22 PostgreSQL expired lock behavior: task-owned one-second lock remained after expiration and rejected reacquisition; only explicit scoped release cleared it; crash recovery is NOT proven |
| 125 | 36346 | 676.263 | PASS B22 official Redis provider: independent process exit, live-lock denial, automatic TTL recovery; native Mercur Cart checkout NOT TESTED on Redis |
| 126 | 140703 | 816.966 | PASS B22 Redis native Cart crash recovery: authorized zero-value Cart blocked before OrderGroup INSERT, independent live lock denied, process group terminated, real 120s TTL recovery, one OrderGroup/Order, unchanged Buyer, zero payment |
| 127 | 164 | 817.130 | PASS B22 native Cart TTL units: actual PostgreSQL Cart lease bounded by 120 seconds on Mercur 2.4; checkout/payment still disabled |
| 128 | 5648 | 822.778 | PASS B22 concurrent native Cart checkout: two separate Medusa processes observed shared PostgreSQL Cart lock after L at PG16 OrderGroup INSERT barrier; one completed Cart, one OrderGroup/Order, zero payment, unchanged Buyer attribution |
| 129 | 219 | 822.997 | PASS B22 Owner authority: advisory barrier proved a real grant revocation commit; native Buyer scope remains authorized by protected Owner, not an obsolete self-grant |
| 130 | 540 | 823.537 | PASS B22 real Mercur validate: protected Owner still authorized after self-grant revoke, but Store Buyer Organization block denies native checkout with zero OrderGroup/Order/payment; unblock restores L |
| 131 | 216 | 823.753 | PASS B22 Chrome/HTTPS/PG16: native Staff action=test changed SMTP credential endpoint safely HTTP400, Owner403, no SMTP TCP/AUTH/DATA, same encrypted settings/audit/outbox |
| 132 | 4441 | 828.194 | PASS B22 Staff real Chrome/HTTPS: delayed Store A HTTP200 after Store B HTTP403 preserves selected Store and private fail-closed status; no mocked response or authorization bypass |
| 133 | 357 | 828.551 | PASS B22 real PG16 native finance graph: Seller-scoped OrderGroup and Order payment/refund relations queried read-only; financial/legal clearance stays false, no payment/return execution |
| 134 | 3811 | 832.362 | PASS B22 Chrome/HTTPS/PG16: platform-closed native-open Seller Owner sale-status accessible and consistent, pause/resume/second closing disabled, direct HTTP403+409, zero voluntary audit/outbox |
| 135 | 30600 | 862.962 | PASS B22 Chrome/HTTPS/PG16: Owner A real private closing GET, split document pagehide and real logout clear old reason and synthetic email-result DOM; Person B real password+MFA login sees no private text and Gamma GET403; Owner A fresh login re-reads authorized reason |
| 136 | 198 | 863.160 | PASS B22 Chrome/HTTPS/PG16: second protected Owner native email verification from pending through real GET/POST to consumed; first Owner revoked proof unchanged, readiness 0-to-1 then cleanup restores 0; private receipts immutable, no mailbox delivery or finalizer |
| 137 | 435 | 863.595 | PASS B22 Chrome/HTTPS/PG16: same strong Person dual Staff/Owner, Owner Seller-lock wait before Staff session wait; HTTP403+409, no deadlock/503, closing/audit/outbox unchanged |
| 138 | 454 | 864.049 | PASS B22 Chrome/HTTPS/PG16: synthetic hashed email link strong Owner POST, foreign/forged CSRF/scanner GET denied, 10+20 server clock starts once, no finalizer or sales reopening |
| 139 | 10507 | 874.556 | PASS B22 Chrome/HTTPS/PG16: independent strong platform closing Staff stops sales, protected Owner sees private reason and submits real UI appeal; wrong Staff/Owner/CSRF/replay rejected, audit/outbox and Owner receipt durable, canonical 10+20 clock started on authenticated Owner link before first appeal; external mailbox delivery unverified and no finalization/native Order changes; Beta Buyer HTTP |
| 140 | 189 | 874.745 | PASS B22 Chrome/HTTPS/PG16: suspended Organization real Admin fallback starts one audited 10+20 clock and visible private Staff notification; Owner list/read denied |
| 141 | 993 | 875.738 | PASS B22 Chrome/HTTPS/PG16: real native Seller with OrderGroup denies unaudited +31d clock HTTP403; Seller name/handle, name transfers and historic Orders unchanged |
| 142 | 46918 | 922.656 | PASS B22 Chrome/HTTPS/PG16: 720-hour Staff preflight false/true, pending first appeal and SMTP admin exception; permanent finalizer denied |
| 143 | 1 | 922.657 | PASS B22 Chrome/HTTPS/PG16: legacy approved Store association with native Seller and strong Staff; revoked and foreign Origin HTTP403; single closing/audit/outbox and Owner notice durable; original application proof restored |
| 144 | 3421 | 926.078 | PASS B22 Chrome/HTTPS/PG16: synthetic T0+11d second-stage Owner request, real protected Owner/foreign Staff/CSRF/replay, one durable audit/outbox and private notice; Store stays closed, original 10+20 clock unchanged; stage time fixture is synthetic, real Owner Chrome form submitted and confirmed |
| 145 | 28172 | 954.250 | PASS B22 Chrome/HTTPS/PG16: independent third Person strong Staff review decision, original Staff self-review denied, private Owner reason/notice, immutable clock and sales block; repeat idempotent, first-stage parallel single decision, revoked grant denied |
| 146 | 3981 | 958.231 | PASS B22 Chrome: explicit buyer.purchase remains mandatory for Alpha Member; cross-Organization, forged actor and revoked Member denied; protected Owner independent |
| 147 | 0 | 958.231 | PASS B22 Chrome: Owner grants and revokes Alpha Member buyer.purchase with real audit/outbox, idempotent replay; independent protected Owner authority creates no self-grant |
| 148 | 457 | 958.688 | PASS B22 Chrome: real secondary Customer unlink control, authorized POST and refreshed GET, PG16 revocation and retired credential, stale native GET denied |
| 149 | 336 | 959.024 | PASS B22 Chrome: no new Organization Admin assignment; Owner HTTP400, membership/audit unchanged |
| 150 | 361 | 959.385 | PASS B22 Chrome: retired company Admin invitation Owner HTTP400; no invitation or audit write |
| 151 | 530 | 959.915 | PASS B22 Chrome: protected Owner excluded from individual products.edit; forged grant/revoke HTTP403, PG16 grant/audit unchanged |
| 152 | 3843 | 963.758 | PASS B22 Chrome: Owner grants active Member scoped products.edit, retry idempotent, foreign Member/staff 403, Owner revokes with PG16 audit/outbox |
| 153 | 2751 | 966.509 | PASS B22 Chrome/HTTP/PG16: Owner revokes legacy Admin products.edit through existing API without restoring Admin grants |
| 154 | 2876 | 969.385 | PASS B22 Owner member-permission policy: protected Owner grant/list 200 despite legacy setting; revoke 200 with audit/outbox |
| 155 | 164 | 969.549 | PASS B22 protected Owner mutation negatives: role-only Owner HTTP 403 on membership role-change and invitation revoke; membership/invitation states and canonical audit/outbox unchanged |
| 156 | 194 | 969.743 | PASS B22 protected Owner management: active role-only Owner 403 membership/invitation/audit/Store reads, invitation create and membership revoke; no invitations, membership or audit/outbox writes |
| 157 | 0 | 969.743 | PASS B22 CR-03 real Chrome/HTTP/PG16: active unprotected Owner 403 for grants and listings; service denies block and revoke, zero audit/outbox writes |
| 158 | 85 | 969.828 | PASS B22 protected Owner management: real pending invitation HTTP 403 for role-only Owner with no DB/audit mutation; same invitation HTTPS 200 revoked by protected Owner with single audit/outbox |
| 159 | 0 | 969.828 | PASS B22 Owner role policy: fixed invitation.manage keeps Owner HTTPS list200; protected Owner revokes with audit/outbox |
| 160 | 135 | 969.963 | PASS B22 explicit permission: protected Owner reads 200; role-only Admin private reads, role edit and invitation create 403; no PG16 writes |
| 161 | 18 | 969.981 | PASS B22 Owner role policy: fixed membership.list keeps Owner HTTPS GET200; Admin403; PG16 data unchanged |
| 162 | 46 | 970.027 | PASS B22 native organization.read role policy: protected Owner remains allowed with legacy setting; Admin/Member unchanged, foreign/role-only Owner denied, native ingress401 |
| 163 | 70 | 970.097 | PASS B22 Owner role policy: fixed audit.timeline.read keeps Owner HTTPS200 and Admin403; PG16 membership/audit/outbox unchanged |
| 164 | 73 | 970.170 | PASS B22 Owner role policy: fixed membership.manage under legacy setting; real Owner HTTP legacy Admin reduction audited |
| 165 | 313 | 970.483 | PASS B22 Owner role policy: fixed products.edit keeps approved Store visible via HTTP with legacy setting; no product intent write |
| 166 | 2333 | 972.816 | PASS B22 native reconciliation confirmed: real Mercur draft already committed, Foundation reserved, authenticated Chrome repair with canonical audit/outbox and zero duplicate products; absent native record stays reserved |
| 167 | 290 | 973.106 | PASS B22 Chrome: protected Owner native draft without self grant, PG16 product_seller/audit/outbox, exact replay no duplicate, conflicting key/foreign Member denied |
| 168 | 4876 | 977.982 | PASS B22 Chrome: revoked Member's preserved Store draft submitted once by fresh-MFA protected Owner through native Mercur; duplicate/stale/CSRF/Member denied, PG16 draft/app/ownership/audit/outbox persisted, Seller pending only |
| 169 | 264 | 978.246 | PASS B22 Chrome/PG16: before-submit stale draft409/zero Seller; concurrent distinct application keys 201+409, one native pending Seller and one durable Origin/audit/outbox |
| 170 | 91 | 978.337 | PASS B22 Chrome/PG16: genuine Owner's expired strong proof and temporarily disabled company policy deny same draft with 403, zero native Seller and unchanged private draft |
| 171 | 476 | 978.813 | PASS B22 Chrome/PG16: two distinct protected Owners same draft/application ID; second HTTPS reserve waits application row before draft; first native claim finish draft NOWAIT free; loser403, creating/submitting and Seller/audit unchanged |
| 172 | 4 | 978.817 | PASS B22 Chrome/PG16: injected native Seller finalization interruption 503, durable creating/submitting, same/different retry409, no duplicate Seller, fault trigger removed |
| 173 | 5488 | 984.305 | PASS B22 Chrome: native Store member connection unauthorized/foreign/CSRF/forged denied, no SellerMember or audit |
| 174 | 2953 | 987.258 | PASS B22 Chrome: native Store member connection via Owner UI persisted one SellerMember and one canonical audit; replay unchanged |
| 175 | 5510 | 992.768 | PASS B22 Chrome/HTTPS/PG16: real SellerMember link then native Owner verification -> own withdrawal SMTP 250, unrelated Owner no mail, 2-attempt persistence, replay-safe, no mailbox delivery claim |
| 176 | 894 | 993.662 | PASS B22 Chrome/HTTPS/PG16: second Person native SellerMember linked through Owner UI; member GET403, test-only protected Owner GET200 own queued receipt and 2/2 coverage, foreign Org403, reversible role removal GET403 and no mailbox delivery/finalizer |
| 177 | 3924 | 997.586 | PASS B22 Chrome/HTTPS/PG16: new protected Owner after actual closing gets source-bound private receipt and independent +24h mail retry; first Owner original clock unchanged, replay safe, revoked access 403, source audit/outbox intact, no SMTP/delivery/finalizer |
| 178 | 270 | 997.856 | PASS B22 Chrome: denied native Member/Store UI stays visible without product submit; verified association enables product form |
| 179 | 584 | 998.440 | PASS B22 Chrome: revoked products.edit prevents native Store connection via Owner HTTP; SellerMember and canonical audit unchanged |
| 180 | 0 | 998.440 | PASS B22 Chrome: real native Member product INSERT and Owner products.edit revoke serialized on PG16; committed product/audit predates revoke; next Member HTTP 403 and zero new product |
| 181 | 2705 | 1001.145 | PASS B22 Chrome/HTTP/PG16: native Mercur Seller creation holds company policy SHARE lock, concurrent platform disable waits then commits, single audit/outbox and two Owner notices; later creation403; pending Seller preserved on reopen |
| 182 | 0 | 1001.145 | PASS B22 Chrome: native Seller creation serialized before denied protected Owner removal; Seller pending, Owner remains active, no unauthorized membership audit |
| 183 | 6152 | 1007.297 | PASS B22 Chrome: Seller context UI includes selected Organization and authorized native Seller; missing-Organization HTTP 400 retained |
| 184 | 32462 | 1039.759 | PASS B22 Chrome+HTTP+PG16 E2E: full Vehicle, Rehber-Vehicle, multi-item Manual Quote lifecycle, PDF/JPG export, archived read-only & negative paths verified |
| 185 | 5517 | 1045.276 | PASS B22 Chrome: observer concealed stale Organization UI; same session explicitly locked over CSRF-protected HTTP, fresh Chrome reload lands on the canonical lock screen (never the credential form) |
| 186 | 15 | 1045.291 | PASS B22 Chrome: native pending Seller on page 2 approved, newer Owner Store separately approved, 30 older non-native records fail closed |
| 187 | 0 | 1045.291 | PASS B22 Chrome: two Person browsers, platform staff-approved native Seller, Owner sees only approved Store; revoked staff denied |
| 188 | 0 | 1045.291 | PASS B22 Chrome: Owner Store application creates pending native Seller and direct Organization link, replay deduped and foreign Organization denied |
| 189 | 0 | 1045.291 | PASS B22 Chrome: native suspension hides only affected Store; unrelated Organization unaffected; approved Store reopens through native workflow |
| 190 | 0 | 1045.291 | PASS B22 Chrome: native OPEN Seller with no approved_at remains hidden despite platform association and Member link |
| 191 | 0 | 1045.291 | PASS B22 Chrome: locked personal session clears Store UI, old opaque cookie rejected and PG16 session locked (unlockable, not revoked) |
| 192 | 0 | 1045.291 | PASS B22 Chrome: real MFA and dual-proof Member link with two Organization scopes; approved synthetic Store fixtures read and revoked access denied |
| 193 | 39144 | 1084.435 | PASS B22 Chrome: MFA session differential, real revoked Staff A cookie ordinary/observer Organization GET403; distinct active-current post-recovery Chrome cookie ordinary/observer GET200, CDP requestId correlated and PG16 verified; no secrets logged |
| 194 | 65152 | 1149.587 | PASS B22 Store price group F-01/F-02: suspended/de-approved Seller and suspended Buyer GET403; real first-party Member unlink between native HTTP scope and Foundation write denies grant403, zero group/audit mutation |
| 195 | 33289 | 1182.876 | PASS B22 Chrome: OrderGroup history HTTPS/PG16 unrelated verified native Customer denied foreign Buyer OrderGroup 403, generic body, no audit writes |
| 196 | 231 | 1183.107 | PASS B22 Chrome: primary Customer native MFA Person session and explicit Staff grant changed company policy through HTTPS, CSRF denied, two canonical Customer audit/outboxes and Owner-only notices; foreign audit denied, revoked task 403 |
| 197 | 9835 | 1192.942 | PASS B22 PG16: duplicate activity direct SQL 23514; original private draft unchanged |
| 198 | 24627 | 1217.569 | PASS B22 Chrome: declared activities and primary activity saved in PG16; foreign and invalid primary denied; reload restores selection |
| 199 | 2 | 1217.571 | PASS B22 Chrome: Person private Organization draft reload; version-2 reappears in list; Taslağı düzenle opens populated form; zero new draft/Organization/Owner/audit write |
| 200 | 0 | 1217.571 | PASS B22 Chrome: Person private Organization draft save/edit, foreign/unauthenticated/CSRF/replay denies, PG16 audit without Organization or Owner |
| 201 | 785 | 1218.356 | PASS B22 PG16/Chrome: legacy-shaped empty activity draft []/NULL, private GET and visible edit persist same id/person to v2; no Organization/Owner |
| 202 | 538 | 1218.894 | PASS B22 Chrome: delayed real draft POST locks selection/form; no stale-value rewrite or silent version overwrite |
| 203 | 526 | 1219.420 | PASS B22 Chrome: 103 private drafts across keyset pages; oldest opened via visible button; foreign Person empty; no Organization/Owner |
| 204 | 3877 | 1223.297 | PASS B22 Chrome: private applicant withdraws draft; foreign/CSRF/stale/replay denied; persisted audit, no Organization/Owner |
| 205 | 35565 | 1258.862 | PASS B22 Chrome: delayed reviewer response after pagehide cannot repopulate private application DOM |
| 206 | 73 | 1258.935 | PASS B22 Chrome/HTTP/PG16: upload scans once and same-signature private preview remains unchanged |
| 207 | 238 | 1259.173 | PASS B22 Chrome/HTTP/PG16: scanned PNG preview loaded and reviewer approval UI gated |
| 208 | 222 | 1259.395 | PASS B22 Chrome/HTTP/PG16: full two-page PDF preview, approval disabled until final page scrolled |
| 209 | 351 | 1259.746 | PASS B22 Chrome/HTTP/PG16: changed signature triggers genuine re-scan; unchanged reuse; damaged PNG regenerated |
| 210 | 0 | 1259.746 | PASS B22 Chrome/HTTP/PG16: staff unscanned document denied, applicant original retained, foreign denied |
| 211 | 7347 | 1267.093 | PASS B22 Chrome/HTTP/PG16: corrected tax certificate resubmission required new upload; two versions retained; withdrawn approval denied |
| 212 | 477 | 1267.570 | PASS B22 Chrome: historical OrderGroup authorized own-Org Customer denies foreign completed OrderGroup HTTP403 with no private fields or audit/outbox writes |
| 213 | 1030 | 1268.600 | PASS B22 Chrome/HTTP/PG16: PNG drag drop requires visible upload, private hash persisted, multi-drop denied, withdrawn without Organization |
| 214 | 1018 | 1269.618 | PASS B22 Chrome/HTTP/PG16: details-only edit preserves scanned document, submit UI and one private revision |
| 215 | 574 | 1270.192 | PASS B22 Chrome/HTTP/PG16: page-1 safe document preview still works after page-2 pagination |
| 216 | 1949 | 1272.141 | PASS B22 Chrome/HTTP/PG16: stale staff reject HTTP409 shows visible conflict and never overwrites withdrawn application |
| 217 | 32 | 1272.173 | PASS B22 Chrome/HTTP/PG16: staff starts in_review, applicant sees stage and withdraws; forged and replayed decisions denied, audit preserved |
| 218 | 8717 | 1280.890 | PASS B22 Chrome/HTTP/PG16: staff UI approve button provisions organization with audit/outbox and protected Owner |
| 219 | 7153 | 1288.043 | PASS B22 Chrome/HTTP/PG16: staff self-review denied on real routes (preview and decision), applicant decision notifications visible with read persistence, processed tab lists decided applications |
| 220 | 201 | 1288.244 | PASS B22 Chrome/HTTP/PG16: staff UI correction and reject buttons persist audited decisions; anonymous, wrong-task, CSRF-less and revoked-grant attempts denied |
| 221 | 10 | 1288.254 | PASS B22 Chrome/HTTP/PG16: reviewer 101 submitted queue pages, unauthorized denied, stale view cleared |
| 222 | 4 | 1288.258 | PASS B22 Chrome/HTTP/PG16: individual business PNG two retained versions, independent staff approval, one Person two protected Owner Organizations, foreign denied |
| 223 | 642 | 1288.900 | PASS B22 Chrome/HTTPS/PG16: native Seller-linked real Order and OrderGroup, independent canonical source+deadline+appeal/outbox fixture at +31d, Staff GET200 and accessible blockers, Owner GET403, appeal still pending, finance/legal unknown and finalizer false; Seller name/URL, native Orders and immutable audit/outbox retained; no external payment or finalization |
| 224 | 570 | 1289.470 | PASS B22 Chrome/HTTPS/PG16: independent Staff rejected first appeal after canonical +31d on native Seller with real Order; HTTPS 200/403, CSRF and conflicting review denied, exact replay, decision audit/outbox and Owner notice retained; appeal pending false, finance/legal unknown and finalizer false, original clock, Seller name and Orders unchanged |
| 225 | 0 | 1289.470 | PASS B22 Chrome/HTTP/PG16: 10 MiB tax cert upload, 10 MiB+1 rejection, private download, corrupt-file submit denial, duplicate-tax confidential flag, staff correction, applicant withdrawal, staff approval/protected Owner |
| 226 | 30457 | 1319.927 | PASS B22 Chrome: B22-02 revoked Beta Organization HTTP403, both Store IDs/names absent |
| 227 | 16 | 1319.943 | PASS B22 Chrome: B22-02 foreign Gamma Organization HTTP403, both Store IDs/names absent |
| 228 | 13 | 1319.956 | PASS B22-02 real Chrome/HTTPS/PG16: one authorized Organization creates two distinct native pending Sellers, actual independent Staff UI clicks open A then B; cross-target 403, Owner 403, replay 409, grant revoke 403, two current Organization links and canonical audit/outbox, Owner UI sees both |
| 229 | 62 | 1320.018 | PASS B22 Chrome: primary Customer protected in UI, no unlink control, forged unlink403 and unchanged PG16 login/proof/audit |
| 230 | 41 | 1320.059 | PASS B22 Chrome: first Person signup HTTPS/PG16, mandatory mobile400, native Customer to one Person, persistent private self-read, no Organization/Staff grant, safe retry and audit privacy |
| 231 | 13 | 1320.072 | PASS B22 real PG16: post-primary-proof forced audit failure rolls back six Foundation tables |
| 232 | 1068 | 1321.140 | PASS B22 Chrome: distinct real TLS client IPs share login/signup budget per source only; 61st login 429, forged headers ignored, independent source 401/409, no Person mutation |

## Limitations and next measurement gates

- This is the first successful timing-evidence run; #866 requires at least three comparable successful runs at the same code/workflow baseline.
- The full B22 step includes ClamAV and harness setup; the scenario summary is the instrumented child duration, not the step duration.
- Redis and Audit need separate isolated producer measurements once their independent jobs are stable.
- No suite split, test skip, mock, TTL shortening, PG lease shortening, or acceptance-gate weakening is represented by this timing run.
