# Test diagnostics standard

DoğruAdres testleri ortak da-test-diagnostic-v1 şemasını kullanır. CI test komutları runner.mjs üzerinden çalıştırılır; komut başlangıcı/sonu, ortam, çıkış kodu ve güvenli hata bağlamı kaydedilir. Test çerçevesi adaptörleri her test vakasının gerçek sonucunu ve varsa beklenen/gerçek değerlerini ekler.

## Kapsam

- Node node:test: runner `--import` ile node-preload.mjs yükler; hem `node:assert` / `node:assert/strict` assertion'larını hem de doğrudan `node:test` named `test` / `it` kayıtlarını sarmalar. Eski `import test from 'node:test'` kullanımları preload kaynak kancasıyla sarılmış named export'a dönüştürülür. Böylece eski dosyalar da callback girdileri, test başlığı, kaynak dosya/satır, assertion gate'leri ve test kimliğiyle ilişkilendirilir. Açık `node-test.mjs` adaptörü aynı mekanizmayı yeni testler için sunar.
- Vitest: `vitest-test.mjs` wraps `test` / `it` callbacks in the shared AsyncLocalStorage context; `expect()` matcher'ları da ortak adaptörle sarılır. Her matcher'ın beklenen/gerçek değerleri ve PASS/FAIL gate kaydı aynı test vakasının bağlamında tutulur.
- Native Bun test imports: bun-preload.mjs installs a runtime resolver plugin that redirects `bun:test` imports to bun-test.mjs (except the adapter's own native import). This makes legacy direct imports use the same per-test callback wrapper and matcher gate context; the Bun self-test verifies the resolver, testcase identity, and assertion correlation. The adapter re-exports the rest of the native module surface to avoid breaking existing imports. Its runtime `onLoad` callback always returns an explicit `{ contents, loader }` result, including excluded and unchanged files; Bun 1.4.2's runtime plugin throws when a matching callback returns `undefined`. Pass-through, unchanged and transformed branches are covered by a dedicated regression test.
- Standalone Bun acceptance scripts (ör. tek dosyalık PG16 senaryoları): runner.mjs bun test dışında çalıştırılan JS/TS dosyalarına da bun-preload.mjs ekler. Script için deterministik bir komut-senaryo kimliği oluşturulur; `node:assert` assertion'ları ve Bun matcher'ları bu kimlik, dosya, güvenli argv özeti ve gerçek RUN_FINISH kaydıyla ilişkilendirilir. Test callback'i bulunmayan standalone dosyalarda dönüştürücü, modül ve yürütülen fonksiyon kapsamlarındaki `const` / `let` / `var` fixture tanımlarının hemen arkasına `SCRIPT_FIXTURE_DECLARATION` snapshot noktası ekler. Alt süreçteki `TEST_FIXTURE_BINDINGS` kayıtları üst süreçte birleştirilerek `RUN_FINISH.initialState.fixtureBindings`, `inputData.fixtureBindings` ve `TEST_SCENARIO_REPORT` içine aktarılır. Test dosyası olarak çalışan standalone script hiçbir gerçek fixture binding'i üretmezse runner başarılı çıkış kodunu korumaz. Bu kayıt tek bir script senaryosunun adımlarını toplar; test framework'ündeki bağımsız test vakalarıyla karıştırılmaz.
- Jest: jest-diagnostics-setup.cjs test adından ve dosyasından deterministik vaka kimliği üretir; `expect()` matcher sarmalayıcısı bu kimliği reporter ile paylaşır. jest-diagnostics-reporter.cjs vaka bitişi, fixture/hata bağlamı ve sonuçları aynı kimlikle toplar. API Jest config'i setup ve reporter'ı varsayılan reporter yanında çalıştırır.
- Bun test: runner.mjs her test komutuna `bun-preload.mjs` ekler. Preload, Bun runtime import resolver eklentisiyle doğrudan `bun:test` importlarını `bun-test.mjs` adaptörüne yönlendirir (adaptörün kendi native importu hariç). Böylece eski testlerde de `createDiagnosticTest()` callback wrapper'ı, gerçek test adı, kaynak dosya, başlangıç snapshot'ı, callback girdileri, assertion gate'leri ve test kimliği aynı vaka altında toplanır. Adaptör native Bun test modülünün diğer export'larını da korur. Adapter/JUnit fallback raporu ayrıca doğrulama amacıyla tutulur; JUnit raporu oluşmazsa veya testcase içermiyorsa başarılı exit kodu verilmez.
- Python unittest: unittest_diagnostics.py başlangıç/sonuç ve traceback'i yazar; `TestCase.assert*` çağrıları otomatik GATE_RESULT üretir. Fixture snapshot'ı ve her assertion gate'i aktif testin testId/testName/testFile kimliği altında tutulur. `assertRaises` / `assertLogs` gibi context manager assertion'ları da çıkışta kaydedilir.
- Tekil gerçek kabul komutları (PostgreSQL, browser, k6, Stryker vb.): komut/ortam, terminal PASS/FAIL/BLOCKED/SKIP gate satırları, gerçek exit code ve stdout/stderr hata bağlamı toplanır. Bu kayıtlar gerçek kabul kanıtının yerine geçmez.

## Otomatik kaynak ve çalışma zamanı bağlamı

Ortak adaptörler, açık `reportTestContext()` bildirimi olmayan eski testler için de her callback çalıştırmasında ayrı bir vaka kimliği ve yapılandırılmış kayıt üretir. Kayıt; gerçek test başlangıç anındaki runtime/platform/CI snapshot'ını, test dosyası ve kayıt satırını, kurulum hook'larının kaynak konumlarını, yakındaki fixture değişken adlarını, callback argümanlarının gerçek çalışma zamanı değerlerini ve her assertion/gate'in beklenen-gerçek değerlerini içerir. Parametreli testlerde her üretilen satır ayrı kimlik ve callback girdisi alır.

**JavaScript çalışma-zamanı fixture yakalama:** Node `node:test` loader'ı, Bun plugin'i ve API Jest/SWC transformer'ı test kaynak kodundaki block-bodied `test()` / `it()` callback'lerini çalışma anında enstrümante eder. Callback içermeyen standalone Bun kabul betikleri için aynı dönüştürücü, komut senaryosunun script kapsamındaki fixture bildirimlerini de çalışma anında enstrümante eder. Callback başlamadan hemen sonra, framework kurulum hook'ları tamamlanmışken, test callback'inin erişebildiği dış fixture değişkenleri getter'larla okunur ve güvenli snapshot olarak kaydedilir. `test.each()` / `it.each()` callback parametreleri gerçek vaka girdisi olarak `inputData.callbackArguments` alanına yazılır. Test gövdesinde `const` / `let` / `var` ile oluşturulan tekil veya destructuring değişkenleri bildirimin hemen ardından ayrı ara kontrol noktaları olarak yakalanır.

Dönüştürücü en fazla 30 callback-girişi binding'i ve her vaka için en fazla 25 yerel binding checkpoint'i kaydeder. İlk fixture snapshot'ı `initialState.fixtureBindings`; parametreli vaka girdileri `inputData.callbackArguments`; test gövdesinde sonradan oluşturulan değerler `fixtureBindingCheckpoints` altında tutulur. Gerçek değer alınamazsa değişken uydurulmaz; erişilemeyen binding adı ve hata türü `unavailableBindings` içinde gösterilir. Terminal kaydındaki `scenarioContextCompleteness.initialState` ve `domainFixtureValues` yalnız gerçek runtime değeri yakalandığında `RUNTIME_CAPTURED` olur. Python unittest adaptörü fixture sözlüğünü `setUp` tamamlandıktan hemen sonra ve test metodu başlamadan önce snapshot alır.

**Kurulum hook'ları:** Dönüştürücü inline `beforeEach`, `beforeAll`, `afterEach` ve `afterAll` hook callback'lerinin hem block-bodied hem de expression-bodied arrow biçimlerini ayrı ayrı enstrümante eder. Hook başlangıcında, hook içindeki her yerel değişken tanımından sonra ve hook sonunda `TEST_FIXTURE_BINDINGS` kaydı üretir. Expression-bodied hook bir Promise/thenable döndürüyorsa bitiş snapshot'ı çözümleme tamamlandıktan sonra alınır. `beforeEach` sonundaki değerler mümkünse aynı framework test-context nesnesi üzerinden, bu mümkün değilse yalnız suite içindeki beklenen hook sayısı gözlenen seri kayıt sayısıyla tam eşleştiğinde ilgili test vakasına bağlanır. `beforeAll` fixture'ları suite kapsamında kalıcı tutulur ve aynı suite içindeki her testin başlangıç kaydına eklenir. Eşzamanlı çalışmada bir hook kaydının hangi vakaya ait olduğu kesin değilse başka bir teste yanlış değer taşımak yerine `hookFixtureCaptureWarnings` alanında belirsizlik raporlanır. Hook içindeki yerel değişkenler `initialState.hookFixtureBindings` ve `inputData.hookFixtureBindings` altında; doğrudan callback tarafından erişilebilen son fixture değerleri ise `initialState.fixtureBindings` altında tutulur.

**Hook sınırı:** Doğrudan yazılmış inline arrow callback'leri otomatik dönüştürülür. Adı değişken üzerinden verilen fonksiyon referansları, imported callback alias'ları ve expression olmayan/alias hook kayıtları otomatik yeniden yazılmaz; bu biçimlerde açık `reportTestContext()` bildirimi gerekir. Statik kaynak envanteri hook tanımlarını gösterebilir ama canlı değer sayılmaz; yalnız `TEST_FIXTURE_BINDINGS` çalışma zamanı kayıtları fixture değerinin gerçekten alındığını kanıtlar.

**Kapsam sınırı:** Şu an dönüştürücü doğrudan `test` / `it` kayıtlarını ve inline arrow hook callback'lerini enstrümante eder. Named/aliased test-registration functions ve desteklenmeyen Jest konfigürasyonları için açık `reportTestContext()` bildirimi gerekir. Kaynakta bulunan fixture değişken adları tek başına çalışma-zamanı fixture değeri sayılmaz.

Terminal test kaydı artık yalnızca son assertion'ı değil, yakalanan bütün gate sonuçlarını, PASS/FAIL/SKIP/unclassified adetlerini, sınır nedeniyle atlanan gate sayısını, callback'in dönüş değerini veya hatasını ve nihai test sonucunu bir arada verir. `expected` test sözleşmesini; `actual` ise callback sonucu ve gate özetini temsil eder. 500 gate sınırı aşılırsa kaydedilenler ile atlananlar ayrı sayılır; kesinti sessizce tam kayıt gibi sunulmaz.

## Tam senaryo raporu sözleşmesi

Her test vakasının terminal sonucundan sonra ayrı bir `TEST_SCENARIO_REPORT` JSONL olayı yazılır. `scenarioReportSchema=da-test-scenario-report-v1` sürümünün zorunlu bölümleri `scenario`, `initialState`, `inputData`, `intermediateGateResults`, `expected` ve `actual` alanlarıdır. `reportStatus=COMPLETE` yalnız altı bölümün de kullanılabilir olması halinde verilir; eksikler `reportMissingSections` içinde listelenir. Assertion üretmeyen vakalarda boş gate dizisi geçerli olabilir; terminal tanı özeti bunu açıklar.

JavaScript/TypeScript ve Python unittest adaptörleri her testin bitişinde bu olayı üretir. Tekil kabul komutlarında aynı rapor `RUN_FINISH` üzerinden oluşturulur. CI, bütün test vakalarında `completeScenarioReportCoveragePercent=100` ve sıfır çözümlenmemiş rapor şartını uygular. Kaynakta elle yazılmış bildirim oranı ayrı ölçülür; runtime raporları bu oranı yapay biçimde yükseltmez.



Depo envanteri birbirinden farklı ölçümleri korur: `explicitScenarioContextCoveragePercent` ve `sourceDeclaredCompleteContextCoveragePercent` kaynakta test callback/metodu içinde elle yazılmış bildirimlerin oranını gösterir; runtime tarafından üretilen raporlar bu oranlara dahil edilmez. `automaticStructuredContextCoveragePercent` ortak yaşam döngüsü ve assertion adaptörleriyle kapsanan vaka oranıdır. `completeScenarioReportCoveragePercent` ise her test bitişinde yayımlanan `TEST_SCENARIO_REPORT` kayıtlarının altı zorunlu bölümünün eksiksiz olma oranıdır; CI hedefi bu ölçümde %100'dür. `fixtureStateCaptureCoveragePercent` her test vakasında gerçek fixture değerini okuyacak runtime yakalama noktasının statik olarak doğrulanmış kapsama oranıdır; tek başına testin o CI koşusunda çalıştırıldığını göstermez. Fiilî çalışma kanıtı, aynı `testId` altında gelen `TEST_FIXTURE_BINDINGS` kayıtları ve terminal `initialState.fixtureStateCapture.runtimeValuesCaptured` alanıdır. Her Node/Bun/Jest vakası callback girişinde, her Python unittest vakası `setUp` sonrasında snapshot üretir; standalone script'ler ise script kapsamındaki fixture tanımlarından sonra snapshot üretir. Çalışan standalone test dosyasında gerçek snapshot hiç oluşmazsa runner `RUN_FIXTURE_CAPTURE_FAIL` kaydı üretir ve komutu başarısız sayar.

Kaynak bağlamı ayrıca depo içi test yolu, test başlığı, kayıt satırı, setup hook satırları, suite yolu, fixture/mock/input değişken adları ve kaynak aralığının kısa SHA-256 parmak izini taşır. Durumlar ayrı yorumlanır: `available`, test dosyası, kayıt satırı ve callback gövdesi eşleşmesinin bulunduğunu; `partial`, dosya ve kayıt satırının bulunduğunu ancak callback gövdesinin statik çözümleyiciyle eşleştirilemediğini; `unavailable`, güvenilir dosya/satır bilgisinin elde edilemediğini; `outside-workspace` ise dosyanın çalışma alanı dışında kaldığını belirtir. Dosya ve kayıt satırı mevcut olan `partial` kayıtlar kaynak metadata kapsamına dahildir; callback gövdesi eşleşmesi ise ayrı bir sayaçta raporlanır. `sourceContextPartialCases` ve `sourceContextUnavailableCases` bu ayrımı korur. `sourceTestBodyEvidenceCoveragePercent`, JavaScript/TypeScript test kayıtlarının kaçında callback gövdesinin statik analiz edildiğini gösterir. Statik kaynak bilgisi gerçek fixture değerlerinin yerine geçmez.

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

## Adaptörlerin açık ve eksiksiz senaryo bildirimi

Her test vakası çalıştırılmadan önce ortak adaptör tarafından ayrıca bir `TEST_CONTEXT` kaydı yayımlanır. Kayıt altı zorunlu bölümü içerir: `scenario`, `initialState`, `inputData`, `intermediateGateResults`, `expected` ve `actual`. JavaScript/TypeScript için bu bildirim test callback'i başlamadan, Python `unittest` için `setUp` tamamlandıktan sonra gerçek fixture snapshot'ıyla, tekil kabul komutları için child process başlatılmadan önce yazılır. Test bitimindeki gerçek gate'ler ve sonuçlar terminal kayıtlarda ayrıca tutulur; başlangıç anındaki `RUNNING` durumu nihai sonuç gibi kullanılmaz.

`explicitScenarioContextCoveragePercent` ve `completeDeclaredContextCoveragePercent` bütün takip edilen vakalarda adaptörün yayımladığı altı bölümlü açık bildirimi sayar. Kaynak dosyada geliştiricinin elle yazdığı bildirimler ayrı metriklerde tutulur: `sourceExplicitScenarioContextCoveragePercent` ve `sourceDeclaredCompleteContextCoveragePercent`. Böylece otomatik adaptör bildirimi, elle yazılmış kaynak bildirimi varmış gibi gösterilmez. CI, açık ve eksiksiz adaptör bildirimi oranlarının %100 olmasını ve eksik vaka sayısının sıfır olmasını zorunlu kılar.


## Source-transform preview versus execution evidence

The repository scenario audit also runs the same source transformer used by the
Node preload, Bun preload plugin and API Jest transformer against every detected
JavaScript/TypeScript test file. It compares the number of callback registrations
found by the source inventory with the number the transformer can instrument,
and compares every inline `beforeEach` / `beforeAll` call with the hook capture
insertions. A named/aliased setup callback that the transformer cannot inspect
is reported as unresolved instead of being counted as captured.

`sourceTransformPreviewCoveragePercent` and
`setupHookTransformPreviewCoveragePercent` are static transformability checks;
they do **not** prove that the test ran or that a runtime value was emitted.
Execution evidence remains the per-run `TEST_SOURCE_TRANSFORM`,
`TEST_FIXTURE_BINDINGS`, `TEST_CASE_*` and `TEST_SCENARIO_REPORT` JSONL
records. The current Vitest wrapper instruments testcase/matcher calls but does
not install the lexical source transformer, so Vitest test files are not treated
as having the same runtime fixture-capture guarantee.


### Runtime fixture capture coverage

The repository scenario audit counts a JavaScript/TypeScript testcase as runtime-fixture-capture-ready only when the exact shared source transform can instrument its callback entry; supported setup-hook registrations must also pass the transform preview. Python unittest cases count only when the shared diagnostic runner is available, which captures live TestCase fixture attributes after setUp and before the test method. Source AST declarations and literal fixture values remain separate inventory evidence and must never be substituted for runtime capture. The repository audit fails if `sourceOnlyFixtureStateCases` is non-zero or runtime fixture capture coverage is below 100%.
