# Test diagnostics standard

DoğruAdres testleri ortak da-test-diagnostic-v1 şemasını kullanır. CI test komutları runner.mjs üzerinden çalıştırılır; komut başlangıcı/sonu, ortam, çıkış kodu ve güvenli hata bağlamı kaydedilir. Test çerçevesi adaptörleri her test vakasının gerçek sonucunu ve varsa beklenen/gerçek değerlerini ekler.

## Kapsam

- Node node:test: runner `--import` ile node-preload.mjs yükler; hem `node:assert` / `node:assert/strict` assertion'larını hem de doğrudan `node:test` named `test` / `it` kayıtlarını sarmalar. Eski `import test from 'node:test'` kullanımları preload kaynak kancasıyla sarılmış named export'a dönüştürülür. Böylece eski dosyalar da callback girdileri, test başlığı, kaynak dosya/satır, assertion gate'leri ve test kimliğiyle ilişkilendirilir. Açık `node-test.mjs` adaptörü aynı mekanizmayı yeni testler için sunar.
- Vitest: `vitest-test.mjs` wraps `test` / `it` callbacks in the shared AsyncLocalStorage context; `expect()` matcher'ları da ortak adaptörle sarılır. Her matcher'ın beklenen/gerçek değerleri ve PASS/FAIL gate kaydı aynı test vakasının bağlamında tutulur.
- Native Bun test imports: bun-preload.mjs installs a runtime resolver plugin that redirects `bun:test` imports to bun-test.mjs (except the adapter's own native import). This makes legacy direct imports use the same per-test callback wrapper and matcher gate context; the Bun self-test verifies the resolver, testcase identity, and assertion correlation. The adapter re-exports the rest of the native module surface to avoid breaking existing imports.
- Standalone Bun acceptance scripts (ör. tek dosyalık PG16 senaryoları): runner.mjs bun test dışında çalıştırılan JS/TS dosyalarına da bun-preload.mjs ekler. Script için deterministik bir komut-senaryo kimliği oluşturulur; `node:assert` assertion'ları ve Bun matcher'ları bu kimlik, dosya, güvenli argv özeti ve gerçek RUN_FINISH kaydıyla ilişkilendirilir. Bu kayıt tek bir script senaryosunun adımlarını toplar; test framework'ündeki bağımsız test vakalarıyla karıştırılmaz.
- Jest: jest-diagnostics-setup.cjs test adından ve dosyasından deterministik vaka kimliği üretir; `expect()` matcher sarmalayıcısı bu kimliği reporter ile paylaşır. jest-diagnostics-reporter.cjs vaka bitişi, fixture/hata bağlamı ve sonuçları aynı kimlikle toplar. API Jest config'i setup ve reporter'ı varsayılan reporter yanında çalıştırır.
- Bun test: runner.mjs her test komutuna `bun-preload.mjs` ekler. Preload, Bun runtime import resolver eklentisiyle doğrudan `bun:test` importlarını `bun-test.mjs` adaptörüne yönlendirir (adaptörün kendi native importu hariç). Böylece eski testlerde de `createDiagnosticTest()` callback wrapper'ı, gerçek test adı, kaynak dosya, başlangıç snapshot'ı, callback girdileri, assertion gate'leri ve test kimliği aynı vaka altında toplanır. Adaptör native Bun test modülünün diğer export'larını da korur. Adapter/JUnit fallback raporu ayrıca doğrulama amacıyla tutulur; JUnit raporu oluşmazsa veya testcase içermiyorsa başarılı exit kodu verilmez.
- Python unittest: unittest_diagnostics.py başlangıç/sonuç ve traceback'i yazar; `TestCase.assert*` çağrıları otomatik GATE_RESULT üretir. Fixture snapshot'ı ve her assertion gate'i aktif testin testId/testName/testFile kimliği altında tutulur. `assertRaises` / `assertLogs` gibi context manager assertion'ları da çıkışta kaydedilir.
- Tekil gerçek kabul komutları (PostgreSQL, browser, k6, Stryker vb.): komut/ortam, terminal PASS/FAIL/BLOCKED/SKIP gate satırları, gerçek exit code ve stdout/stderr hata bağlamı toplanır. Bu kayıtlar gerçek kabul kanıtının yerine geçmez.

## Otomatik kaynak ve fixture bağlamı

Ortak adaptörler, açık `reportTestContext()` bildirimi olmayan eski testler için de kaynak bağlamı üretir. JSONL test kayıtlarında `scenario.sourceContext` ve `inputData.sourceContext` alanları şu bilgileri taşır: test dosyasının depo içi yolu, test başlığı, kayıt satırı, önceden tanımlanmış `beforeEach` / `beforeAll` gibi kurulum kancalarının satırları, test çevresindeki fixture/mock/input değişken adları ve bu kaynak aralığının kısa SHA-256 parmak izi. Kaynak bağlamı test adı ve kayıt satırından türetilir; test dosyası çalışma alanı dışındaysa veya satır çözümlenemiyorsa bunun yerine `partial`, `unavailable` ya da `outside-workspace` durumu bildirilir.

Bu statik kaynak bilgisi gerçek fixture değerlerinin yerine geçmez ve fixture değerleriymiş gibi yorumlanmamalıdır. Çalışma anındaki callback argümanları ve assertion gate'lerinin gerçek `expected` / `actual` değerleri ayrı kaydedilir. Otomatik senaryo indeksi; test dosyası/satırı, test başlığı, yakın fixture değişken adları ve `beforeEach` / `beforeAll` gibi setup hook adlarını toplar. Jest reporter tabanlı testlerde de aynı kaynak indeksi test kimliğine bağlanır. Python unittest tarafında `TestCase` fixture sözlüğü, `setUp` sonrasında ilk assertion anında ayrıca snapshot alınır. Hassas alanlar ortak redaksiyon ve boyut sınırlarından geçer. Bu sayede eski testlere ayrı ayrı varsayımsal senaryo verileri yazmadan kaynak ve çalışma zamanı kanıtları bir arada tutulur.

Depo envanteri, açık senaryo bağlamı ile otomatik kaynak bağlamını ayrı ölçer. `explicitScenarioContextCoveragePercent` yalnızca açık `reportTestContext()` / `report_test_context()` bildirimi sayısını; `sourceContextMetadataCoveragePercent` ise kaynak konumuyla eşleştirilebilen test vakalarının oranını gösterir. Bu iki yüzde birbirinin yerine kullanılamaz.

## Yeni test yazma kuralı

Node testlerinde node-test.mjs, Vitest testlerinde vitest-test.mjs, Jest testlerinde jest-test.mjs, Bun testlerinde bun-test.mjs içinden test/it içe aktarın. **Eklenen her test vakası** ya kendi callback'i içinde reportTestContext() ile açık fixture/senaryo bağlamı bildirmeli ya da `createDiagnosticTest()` + `createDiagnosticAssert()` ikilisini birlikte kullanmalıdır. İkinci seçenek her kayıt için çalışma ortamı ve callback girdilerini otomatik kaydeder; her assertion için de beklenen/gerçek değeri içeren GATE_RESULT üretir. Python unittest testlerinde her yeni test metodu report_test_context() çağırmalıdır. CI PR sözleşmesi her yeni test callback'ini ayrı doğrular; otomatik yaşam döngüsü adaptörü tek başına yeterli değildir, assertion adaptörü de zorunludur. Mevcut `test.each()` / `it.each()` / `test.for()` / `it.for()` kayıtları ortak adaptörde her callback çağrısı için ayrı vaka kimliği, vaka indeksi, callback girdisi ve gate geçmişi alır; satırlar birbirinin tanılama kayıtlarını paylaşmaz. Yeni parametreli test ekleri ise statik sözleşmenin her üretilen satıra açık senaryo bağlamı bağlayabildiğini göstermelidir; aksi halde CI bunları reddeder. initialState başlangıç fixture/bağımlılık durumunu, inputData sentetik senaryo girdilerini, intermediateGateResults ara kararları, expected ve actual ise kontrol edilen sonucu içermelidir. Assertion sonuçları da GATE_RESULT kayıtlarına dönüştürülür. Girdiler sentetik ve hassasiyetsiz olmalıdır.

~~~js
import { test, reportTestContext, reportGateResult } from '../testing/node-test.mjs';
test('expired invitation is rejected', async t => {
  reportTestContext(t, {
    initialState: { invitationState: 'expired', clock: 'fixed-test-clock' },
    inputData: { invitationId: 'synthetic-invitation', tokenState: 'expired' },
    gateResults: [{ gate: 'token-expiry', expected: 'expired', actual: 'expired', status: 'PASS' }],
    expected: { httpStatus: 410 },
    actual: { httpStatus: 410 }
  });
  reportGateResult('expired-invitation-response', { httpStatus: 410 }, { httpStatus: 410 });
});
~~~

## Tüm depo senaryo bağlamı envanteri

`audit-test-scenario-coverage.mjs <base-sha> <head-sha>` exact iki commit ağacındaki bütün takip edilen test dosyalarını okur. Her dosya için test kaydı/metot sayısını, açık senaryo bağlamı bildirimlerini, parametreli kayıtları, kullanılan otomatik adaptörü ve kapsam derecesini raporlar:

- `FULL_AUTO`: test-vaka kimliği ve yaşam döngüsü yanında matcher/assertion gate'leri de aynı vaka bağlamına bağlanır.
- `PARTIAL`: test adı/sonucu kaydedilir; ancak assertion veya senaryo bağının tamamı garanti edilmez.
- `UNVERIFIED`: dosyanın kullandığı framework/runner için ortak bağlamlandırma doğrulanamamıştır.

Rapor `repo-scenario-audit.json` olarak üretilir ve Foundation CI artifact'ine eklenir. Bu envanter kaynak koddan statik bir değerlendirmedir; bir testin o CI koşusunda gerçekten çalıştırıldığını kanıtlamaz. Çalıştırma kanıtı RUN_START/RUN_FINISH ve test-vaka kayıtlarıyla ayrıca değerlendirilir.

## JSONL ve güvenlik

Her satır bağımsız JSON nesnesidir. Temel alanlar schema, recordId, runId, timestamp, runner ve event'tir. Olay türüne göre testId, testName, testFile, initialState, inputData, intermediateGateResults, expected, actual, status, durationMs ve error bulunur.

RUN_START/RUN_FINISH kayıtları gerçek komut çıkış kodunu saklar; non-zero değer PASS'e çevrilmez. JUnit, Node reporter ve Python sonuçları aynı JSONL dosyasına eklenir. CI job'ları dosyaları kısa ömürlü Actions artifact'i olarak yükler.

Parola, token, API key, authorization, cookie, credential, secret, DSN ve bağlantı dizesi alanları maskelenir. Runtime ortam değişkenlerinin değerleri dökülmez; yalnız sınırlı CI kimlik alanları kaydedilir. Teşhis kodu test hatasını yutmaz, exit code'u değiştirmez ve sonucu başarılı olarak yeniden sınıflandırmaz.


### Adapter self-tests

Foundation runs the Node reporter/serializer/contract tests, Python unittest assertion and redaction tests, and a Bun JUnit + matcher test. These are separate from the product suites so a diagnostics adapter regression fails the same required CI job.
