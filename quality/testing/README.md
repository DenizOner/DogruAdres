# Test diagnostics standard

DoğruAdres testleri ortak da-test-diagnostic-v1 şemasını kullanır. CI test komutları runner.mjs üzerinden çalıştırılır; komut başlangıcı/sonu, ortam, çıkış kodu ve güvenli hata bağlamı kaydedilir. Test çerçevesi adaptörleri her test vakasının gerçek sonucunu ve varsa beklenen/gerçek değerlerini ekler.

## Kapsam

- Node node:test: runner `--import` ile node-preload.mjs yükler; bütün `node:assert` / `node:assert/strict` çağrıları GATE_RESULT üretir. node-test.mjs adaptörü ek test bağlamını, özel reporter test-vakası başlangıç ve bitişini kaydeder.
- Vitest: `vitest-test.mjs` wraps `test` / `it` callbacks in the shared AsyncLocalStorage context and records each case start, completion, file, callback inputs and matcher gate.
- Jest: jest-diagnostics-setup.cjs her test başlangıcını, `expect()` matcher sarmalayıcısı her matcher kararını ve jest-diagnostics-reporter.cjs test-vakası bitişi/hata ayrıntılarını toplar. API Jest config'i setup ve reporter'ı varsayılan reporter yanında çalıştırır.
- Bun test: runner.mjs her test komutuna `bun-preload.mjs` ekler. Pinned Bun 1.4.2'de `beforeEach` / `afterEach` hook'ları test kimliğini sağlamadığı için lifecycle kaydı `bun-test.mjs` içindeki `createDiagnosticTest()` wrapper'ında üretilir; gerçek test adı, kaynak dosya, başlangıç durumu, callback girdisi, süre, PASS/FAIL ve hata bağlamı kaydedilir. Preload matcher sonuçlarını AsyncLocalStorage test kimliğine bağlar. Adapter kullanmayan eski native Bun testleri JUnit raporundan test adı, dosya, satır, süre, beklenen/gerçek ve nihai durum alanlarıyla ortak kayda dönüştürülür; bu kayıtlar `native-junit-fallback` olarak açıkça işaretlenir. JUnit raporu oluşmazsa veya testcase içermiyorsa başarılı exit kodu verilmez.
- Python unittest: unittest_diagnostics.py başlangıç/sonuç ve traceback'i yazar; `TestCase.assert*` çağrıları otomatik GATE_RESULT üretir. `assertRaises` / `assertLogs` gibi context manager assertion'ları da çıkışta kaydedilir.
- Tekil gerçek kabul komutları (PostgreSQL, browser, k6, Stryker vb.): komut/ortam, terminal PASS/FAIL/BLOCKED/SKIP gate satırları, gerçek exit code ve stdout/stderr hata bağlamı toplanır. Bu kayıtlar gerçek kabul kanıtının yerine geçmez.

## Yeni test yazma kuralı

Node testlerinde node-test.mjs, Vitest testlerinde vitest-test.mjs, Jest testlerinde jest-test.mjs, Bun testlerinde bun-test.mjs içinden test/it içe aktarın. **Eklenen her test vakası** ya kendi callback'i içinde reportTestContext() ile açık fixture/senaryo bağlamı bildirmeli ya da `createDiagnosticTest()` + `createDiagnosticAssert()` ikilisini birlikte kullanmalıdır. İkinci seçenek her kayıt için çalışma ortamı ve callback girdilerini otomatik kaydeder; her assertion için de beklenen/gerçek değeri içeren GATE_RESULT üretir. Python unittest testlerinde her yeni test metodu report_test_context() çağırmalıdır. CI PR sözleşmesi her yeni test callback'ini ayrı doğrular; otomatik yaşam döngüsü adaptörü tek başına yeterli değildir, assertion adaptörü de zorunludur. Yeni `test.each()` / `it.each()` / `test.for()` / `it.for()` kayıtları her üretilen vaka için ayrı bağlamı kanıtlayamadığımız için reddedilir; senaryolar ayrı, açık `test()` kayıtları olarak yazılmalıdır. initialState başlangıç fixture/bağımlılık durumunu, inputData sentetik senaryo girdilerini, intermediateGateResults ara kararları, expected ve actual ise kontrol edilen sonucu içermelidir. Assertion sonuçları da GATE_RESULT kayıtlarına dönüştürülür. Girdiler sentetik ve hassasiyetsiz olmalıdır.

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

## JSONL ve güvenlik

Her satır bağımsız JSON nesnesidir. Temel alanlar schema, recordId, runId, timestamp, runner ve event'tir. Olay türüne göre testId, testName, testFile, initialState, inputData, intermediateGateResults, expected, actual, status, durationMs ve error bulunur.

RUN_START/RUN_FINISH kayıtları gerçek komut çıkış kodunu saklar; non-zero değer PASS'e çevrilmez. JUnit, Node reporter ve Python sonuçları aynı JSONL dosyasına eklenir. CI job'ları dosyaları kısa ömürlü Actions artifact'i olarak yükler.

Parola, token, API key, authorization, cookie, credential, secret, DSN ve bağlantı dizesi alanları maskelenir. Runtime ortam değişkenlerinin değerleri dökülmez; yalnız sınırlı CI kimlik alanları kaydedilir. Teşhis kodu test hatasını yutmaz, exit code'u değiştirmez ve sonucu başarılı olarak yeniden sınıflandırmaz.


### Adapter self-tests

Foundation runs the Node reporter/serializer/contract tests, Python unittest assertion and redaction tests, and a Bun JUnit + matcher test. These are separate from the product suites so a diagnostics adapter regression fails the same required CI job.
