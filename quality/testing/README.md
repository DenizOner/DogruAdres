# Test diagnostics standard

DoğruAdres testleri ortak da-test-diagnostic-v1 şemasını kullanır. CI test komutları runner.mjs üzerinden çalıştırılır; komut başlangıcı/sonu, ortam, çıkış kodu ve güvenli hata bağlamı kaydedilir. Test çerçevesi adaptörleri her test vakasının gerçek sonucunu ve varsa beklenen/gerçek değerlerini ekler.

## Kapsam

- Node node:test: node-test.mjs adaptörü ve özel reporter; test başlangıcı, geçişi, başarısızlığı, atlanması ve assertion hata nesnesi kaydedilir.
- Jest: jest-diagnostics-reporter.cjs suite/test-case sonuçlarını ve Jest failure ayrıntılarını toplar. API Jest config'i bunu varsayılan reporter yanında çalıştırır.
- Bun test: runner.mjs, Bun JUnit reporter'ını etkinleştirir ve her testcase sonucunu JSONL şemasına dönüştürür.
- Python unittest: unittest_diagnostics.py başlangıç/sonuç, traceback ve açıkça bildirilen test bağlamını yazar.
- Tekil gerçek kabul komutları (PostgreSQL, browser, k6, Stryker vb.): komut/ortam, terminal PASS/FAIL/BLOCKED/SKIP gate satırları, gerçek exit code ve stdout/stderr hata bağlamı toplanır. Bu kayıtlar gerçek kabul kanıtının yerine geçmez.

## Yeni test yazma kuralı

Node testlerinde node-test.mjs, Jest testlerinde jest-test.mjs, Bun testlerinde bun-test.mjs içinden test/it içe aktarın. **Eklenen her test vakası** kendi callback'i içinde reportTestContext() çağırmalı; Python unittest testlerinde her yeni test metodu report_test_context() çağırmalıdır. CI PR sözleşmesi eklenen test ve bağlam çağrılarının sayısını karşılaştırır. initialState başlangıç fixture/bağımlılık durumunu, inputData sentetik senaryo girdilerini, intermediateGateResults ara kararları, expected ve actual ise kontrol edilen sonucu içermelidir. Assertion sonuçları da GATE_RESULT kayıtlarına dönüştürülür. Girdiler sentetik ve hassasiyetsiz olmalıdır.

~~~js
import { test, reportTestContext, reportGateResult } from '../testing/node-test.mjs';
test('expired invitation is rejected', async t => {
  reportTestContext(t, {
    initialState: { invitationState: 'expired', clock: 'fixed-test-clock' },
    inputData: { invitationId: 'synthetic-invitation', tokenState: 'expired' },
    gateResults: [{ gate: 'token-expiry', expected: 'expired', actual: 'expired', status: 'PASS' }],
    expected: { httpStatus: 410 }
  });
  reportGateResult('expired-invitation-response', { httpStatus: 410 }, { httpStatus: 410 });
});
~~~

## JSONL ve güvenlik

Her satır bağımsız JSON nesnesidir. Temel alanlar schema, recordId, runId, timestamp, runner ve event'tir. Olay türüne göre testId, testName, testFile, initialState, inputData, intermediateGateResults, expected, actual, status, durationMs ve error bulunur.

RUN_START/RUN_FINISH kayıtları gerçek komut çıkış kodunu saklar; non-zero değer PASS'e çevrilmez. JUnit, Node reporter ve Python sonuçları aynı JSONL dosyasına eklenir. CI job'ları dosyaları kısa ömürlü Actions artifact'i olarak yükler.

Parola, token, API key, authorization, cookie, credential, secret, DSN ve bağlantı dizesi alanları maskelenir. Runtime ortam değişkenlerinin değerleri dökülmez; yalnız sınırlı CI kimlik alanları kaydedilir. Teşhis kodu test hatasını yutmaz, exit code'u değiştirmez ve sonucu başarılı olarak yeniden sınıflandırmaz.
