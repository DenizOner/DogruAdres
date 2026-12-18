# B22 Chrome Core — gerçek senaryo timing run #50115345430

**Tarih:** 17 Aralık 2026  
**Run:** [50115345430](https://github.com/DenizOner/DogruAdres/actions/runs/50115345430)  
**PR:** [#882](https://github.com/DenizOner/DogruAdres/pull/882)  
**PR head:** `cbf659245345baedc70741eeb0a99bf6665eb4f8`  
**Merge ref commit:** `b6a6ded12de19a9b842a65e732563edf53b24c6a`  
**Base:** `40c5b6505719a07360383fdc7b033affa9e3a30e`  
**B22 Chrome job:** `154527129772`  
**B22 Audit job:** `154527129902`  
**Aggregate gate:** `154544246939`

> Bu rapor tek bir exact-head başarılı workflow run'ını kaydeder. Üç tekrarlı optimized baseline kabulü değildir; #866/#874 açık kalır.

## 1. Gerçek çalışma sonucu

Aynı workflow run'ında aşağıdaki işler `success`:
- Foundation static checks (API TypeScript/build, focused security, authorization, SMTP privacy, coverage inventory).
- B22 Chrome Core — gerçek Chrome, HTTPS, PG16, Redis, ClamAV.
- B22 Audit Lease & Native Worker Recovery — ayrı PG16 job.
- MFA isolated PG16, API build, R1 Windows Authz, CodeQL ve B22 Admin/Vehicle/Verification.
- B22 aggregate browser acceptance ve fail-closed provenance gate.

B22 Chrome job'ının gerçek step logunda harness komutu **17:41:20.994 UTC** anında başlamış, timing summary **18:04:01.100 UTC** anında yazılmıştır: **22:40.106** toplam Chrome/Medusa step süresi. Child scenario timing summary ise **1,344,180 ms = 22:24.180** ölçmüştür; ilk PASS marker'ı child başlangıcından 66.812 saniye sonra geldiği için bu iki değer aynı ölçüm sınırı değildir.

ClamAV signature/probe adımları gerçek daemon ve gerçek EICAR/clean PNG/raster/PDF denemeleri ile `success`; Chrome akışı mock edilmedi veya atlanmadı.

## 2. Timing provenance bütünlüğü

Run'ın `b22-core-provenance` artifact'ından indirilen `provenance.json` ve `b22-core.log` birlikte doğrulandı:
- Schema: `PRODUCER-PROVENANCE-v2`
- Test: `foundation-medusa-cli:b22 = PASS`
- Exact PR head/base/merge ref/run ID/attempt manifest içinde eşleşiyor.
- `B22-SCENARIO-TIMING-v1`: **231 event**, **1,344,180 ms** toplam child süresi.
- Tek summary, sequential index, monotonic elapsed ve her delta'nın önceki rounded elapsed farkına tam eşitliği doğrulandı.
- `b22-core.log` SHA-256: `2ba31bd016d9a6666074c4f3c9373c84e17b530c07c6e5728fd3a2ec90b26953` (provenance fileHashes ile eşleşiyor).
- Artifact ID: `17146103812`; log ve manifest zip içinde hash'lenmiş.

**Önemli ayrım:** Producer'ın zorunlu test manifestinde dokuz kabul marker'ı vardır. Timing log'undaki 231 olay, child süreçten gelen tüm runtime `PASS B22` sınırlarının zamanlamasıdır; bunlar 231 benzersiz test case veya 231 bağımsız test anlamına gelmez.

## 3. Önceki başarılı baseline ile kıyas

Önceki dört başarılı B22 run'ının Chrome step değerleri: **25:04, 24:27, 25:15, 24:39**. Ortalama **24:51.25**, medyan **24:51.5** (aralık 24:27–25:15).

Bu run'daki Chrome/Medusa step süresi **22:40.106**:
- Baseline ortalamaya göre yaklaşık **2:11.1 daha kısa**.
- Gözlenen fark yaklaşık **%8.8**.
- Tek optimized run olduğu için bu fark henüz kalıcı hızlanma olarak kabul edilmemeli; aynı test kapsamıyla en az iki ilave başarılı ölçüm gerekiyor.

## 4. Uzun marker-arası ölçüm pencereleri

Aşağıdaki değerler bir PASS timing marker'ından sonraki PASS timing marker'ına kadar geçen süredir. Bunlar aradaki tüm hazırlık/temizlik/alt işlemleri kapsayabilir; tek bir testin saf execution süresi olarak okunmamalıdır.

| Event index | Marker-arası pencere | Sonraki marker özeti |
|---:|---:|---|
| 126 | 140.264 s | Native Cart TTL units; Mercur 2.4 gerçek PostgreSQL Cart lease sınırı 120 s |
| 1 | 66.812 s | İlk canonical Person/Chrome/PG16 marker'ına kadar başlangıç |
| 193 | 65.943 s | Store price-group F-01/F-02; suspended Seller/Buyer ve unlink authorization |
| 23 | 58.037 s | Aynı adlı Member'larda sayfa 1/4 grant revoke ayrımı |
| 107 | 47.808 s | Staff Persons yarışında Store name-right transfer advisory lock |
| 141 | 47.628 s | 720-hour Staff preflight ve appeal/SMTP admin exception |
| 192 | 40.798 s | Revoked/current Staff session differential ve CDP correlation |
| 204 | 36.218 s | Pagehide sonrası gecikmiş reviewer response DOM koruması |
| 125 | 36.217 s | Official Redis provider process/lock/TTL recovery; native Mercur checkout açıkça NOT TESTED |
| 99 | 33.047 s | Isolated Next.js/native Mercur ingress ve Store handle lifecycle |
| 183 | 32.472 s | Vehicle/Rehber-vehicle/multi-item quote/PDF/JPG E2E |
| 11 | 32.183 s | Platform notification settings keyboard activation |

Bu sıralama sonraki shard envanteri için öncelik sinyalidir; tek başına bağımsız fixture veya test taşıma kararı değildir. Özellikle #126'nın PostgreSQL Cart lease testi ile #125'in Redis provider crash/TTL testi ayrı native davranışlardır; birini diğerinin kanıtı olarak göstermemek gerekir.

## 5. Ayrı Audit job kanıtı

Aynı run'da `b22-audit-recovery-provenance` artifact'ı da üretildi ve aggregate gate tarafından indirildi:
- Artifact ID: `17146251105`
- Audit manifest test: `audit-worker-recovery:isolated = PASS`
- Altı zorunlu line-start kanıtı: native CLI PG16 migration, gerçek User/AuthIdentity/Organization/verified invitation fixture, committed lost-ACK, doğal 60s PG lease expiry, SIGKILL sonrası native Medusa cron ve final isolated recovery.
- Audit log SHA-256: `e2ec69dc1eb901ba0dae39245e9f421f3277c72643ead8e1a0d52c2cb9485567`.

## 6. Açık kabul koşulları

- [ ] Aynı güncel main/base üzerinde en az iki ilave optimized B22 run ile süre farkının tekrarı.
- [ ] Bu timing pencerelerinin kaynak senaryo/fixture dependency graph ile eşleştirilmesi.
- [ ] Store Admin, Buyer/Seller Commerce ve Lifecycle shard'larının her birinde gerçek isolated DB/Redis/Chrome/TLS ownership kanıtı.
- [ ] Bağımsız read-only reviewer sonucu.
- [ ] PR'ın güncel main üzerine taşınmasından sonra tüm required checks ve aggregate provenance yeniden PASS.

**Sonuç:** Tek exact-head run'da gerçek B22 Chrome/ClamAV ve ayrı Audit shard'ı PASS; ölçüm 231 runtime timing event'i içeriyor ve Chrome step'i önceki dört-run ortalamasından yaklaşık %8.8 daha kısa. Ancak henüz üç-run benchmark, tüm suite decomposition veya #865/#866/#874 kapanışı değildir.
