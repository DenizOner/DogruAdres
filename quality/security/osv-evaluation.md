# OSV per-advisory değerlendirme kaydı (GAP-R14 remediation)

Tarih: 2026-12-10 · Kaynak: osv-scanner v2.7.1, güncel main `bun.lock` (merge sonrası ağaç; 28 açık bulgu)
Bu kayıt, PR #748 öncesi lockfile ile üretilmiş ilk değerlendirmeyi supersede eder: #748 (merge `1af26041`) 33 bulguyu güvenli sürümlere geçişle giderdi; o satırlar aşağıdaki ekte SUPERSEDED olarak listelenir ve açık bulgu sayılmaz.
Yöntem: her bulgu için doğrudan/transitif ayrımı workspace `package.json` kesişimiyle; kullanım kanıtı `packages/api/src` + `apps/*/src` altında paket adına yapılan import aramasıyla (dosya listesi); sabit sürüm advisory affected-range `fixed` olayından. Bu kayıt statik kanıttır; çalışma-zamanı istismar kanıtı değildir. NO_SRC_IMPORT_FOUND etiketi yalnızca doğrudan src importu bulunamadığını söyler; framework üzerinden çözülen kullanım ayrıca #745 içinde doğrulanmalıdır. Hiçbir bulgu gizlenmedi; uygulama ayrı takip işi #745'tedir.

| Paket@Sürüm | Advisory | CVSS | Kök | Src kullanımı | Düzeltme | Karar |
|---|---|---|---|---|---|---|
| react-router@7.18.2 | GHSA-2rq8-3rm6-2w8f (CVE-2026-139995) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H | transitive | src import yok | FIX_AVAILABLE@8.5.1 | NO_SRC_IMPORT_FOUND |
| react-router@7.18.2 | GHSA-7m2v-44vx-v55w (CVE-2026-139997) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:P/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@8.3.1 | NO_SRC_IMPORT_FOUND |
| react-router@7.18.2 | GHSA-8wpx-2pj4-ggvx (CVE-2026-139999) | CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:P/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@8.3.1 | NO_SRC_IMPORT_FOUND |
| react-router@7.18.2 | GHSA-mjj8-rxh9-q8f5 (CVE-2026-139994) | CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:N/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@7.18.4 | NO_SRC_IMPORT_FOUND |
| react-router@7.18.2 | GHSA-qhgm-jj2j-75wj (CVE-2026-139996) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N | transitive | src import yok | FIX_AVAILABLE@8.5.1 | NO_SRC_IMPORT_FOUND |
| react-router@7.18.2 | GHSA-x8j4-g9rr-8j87 (CVE-2026-139998) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@8.3.1 | NO_SRC_IMPORT_FOUND |
| postcss@8.4.31 | GHSA-6g55-p6wh-862q (CVE-2026-45623) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N | direct | src import yok | FIX_AVAILABLE@8.5.12 | DIRECT_DEP_NO_SRC_IMPORT_FOUND |
| postcss@8.4.31 | GHSA-fxqj-rqcc-2cmp (CVE-2026-69153) | CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N | direct | src import yok | FIX_AVAILABLE@8.5.23 | DIRECT_DEP_NO_SRC_IMPORT_FOUND |
| postcss@8.4.31 | GHSA-qx2v-qp2m-jg93 (CVE-2026-41305) | CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N | direct | src import yok | FIX_AVAILABLE@8.5.10 | DIRECT_DEP_NO_SRC_IMPORT_FOUND |
| postcss@8.4.31 | GHSA-r28c-9q8g-f849 (CVE-2026-73646) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N | direct | src import yok | FIX_AVAILABLE@8.5.18 | DIRECT_DEP_NO_SRC_IMPORT_FOUND |
| css-what@6.2.2 | GHSA-2xp8-p559-r942 (CVE-2026-141400) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L | transitive | src import yok | FIX_AVAILABLE@8.1.0 | NO_SRC_IMPORT_FOUND |
| css-what@6.2.2 | GHSA-4x64-245j-54h4 (CVE-2026-141401) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@8.1.0 | NO_SRC_IMPORT_FOUND |
| css-what@6.2.2 | GHSA-9j36-46c5-8qff (CVE-2026-141399) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L | transitive | src import yok | FIX_AVAILABLE@8.1.0 | NO_SRC_IMPORT_FOUND |
| sharp@0.33.5 | GHSA-f88m-g3jw-g9cj (CVE-2026-114113) | CVSS:4.0/AV:L/AC:L/AT:N/PR:L/UI:N/VC:L/VI:H/VA:H/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@0.35.0 | NO_SRC_IMPORT_FOUND |
| sharp@0.33.5 | GHSA-rgj7-g3m4-5g8c (CVE-2026-114112) | CVSS:4.0/AV:L/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H | transitive | src import yok | FIX_AVAILABLE@0.35.4 | NO_SRC_IMPORT_FOUND |
| sharp@0.33.5 | GHSA-wq5f-xc86-pv6w (CVE-2026-114111) | CVSS:4.0/AV:L/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H | transitive | src import yok | FIX_AVAILABLE@0.35.5 | NO_SRC_IMPORT_FOUND |
| glob@14.0.2 | GHSA-c6wh-w8c3-cv3g (CVE-2026-144291) | CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@14.0.6 | NO_SRC_IMPORT_FOUND |
| glob@14.0.2 | GHSA-qxr8-q827-836c (CVE-2026-137196) | CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@14.0.6 | NO_SRC_IMPORT_FOUND |
| image-size@1.2.1 | GHSA-5p2g-fcmc-qvqq (CVE-2025-71329) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H; CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@2.0.3 | NO_SRC_IMPORT_FOUND |
| image-size@1.2.1 | GHSA-w3rx-r6r6-pgpr (CVE-2025-71330) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H; CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N/E:X/CR:X/IR:X/AR:X/MAV:X/MAC:X/MAT:X/MPR:X/MUI:X/MVC:X/MVI:X/MVA:X/MSC:X/MSI:X/MSA:X/S:X/AU:X/R:X/V:X/RE:X/U:X | transitive | src import yok | FIX_AVAILABLE@2.0.3 | NO_SRC_IMPORT_FOUND |
| minimatch@10.2.6 | GHSA-c859-jr93-m5j4 (CVE-2026-140006) | CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@11.0.8 | NO_SRC_IMPORT_FOUND |
| minimatch@10.2.6 | GHSA-g3hv-75wg-m249 (CVE-2026-118764) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@11.0.1 | NO_SRC_IMPORT_FOUND |
| ajv@8.13.0 | GHSA-2g4f-4pwh-qvx6 (CVE-2025-69873) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N/E:P | transitive | src import yok | FIX_AVAILABLE@6.14.0 | NO_SRC_IMPORT_FOUND |
| elliptic@6.6.1 | GHSA-848j-6mx2-7j84 (CVE-2025-14505) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:L; CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:L/VI:L/VA:L/SC:N/SI:N/SA:N/E:P | transitive | src import yok | NO_FIX_IN_ADVISORY | NO_SRC_IMPORT_FOUND |
| glob@7.2.3 | GHSA-c6wh-w8c3-cv3g (CVE-2026-144291) | CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@14.0.6 | NO_SRC_IMPORT_FOUND |
| i18next@23.7.11 | GHSA-6jcc-5g8w-32mx (CVE-2026-63402) | CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:L/A:H | direct | apps/vendor/src/routes/returns/returns-api.ts, apps/vendor/src/routes/returns/ReturnsStatsAndFilters.tsx (+5 dosya) | FIX_AVAILABLE@26.3.4 | REACHABLE_FROM_SRC |
| uuid@9.0.1 | GHSA-w5hq-g745-h8pq (CVE-2026-41907, CVE-2026-41988) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N; CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N | direct | src import yok | FIX_AVAILABLE@13.0.1 | DIRECT_DEP_NO_SRC_IMPORT_FOUND |
| webpack-dev-middleware@6.1.3 | GHSA-g84c-rxfj-3j2c (CVE-2026-76844) | CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:H/I:N/A:N | transitive | src import yok | FIX_AVAILABLE@7.4.6 | NO_SRC_IMPORT_FOUND |

## Ek: #748 ile giderilen bulgular (2ee19995 lockfile'ındaki 61'den superseded olanlar)

| Paket@Sürüm | Advisory | CVSS | Kök | Src kullanımı | Düzeltme | Karar |
|---|---|---|---|---|---|---|
| react-router@7.18.1 | GHSA-2rq8-3rm6-2w8f (CVE-2026-139995) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H | transitive | src import yok | FIX_AVAILABLE@8.5.1 | SUPERSEDED_BY_748 |
| react-router@7.18.1 | GHSA-7m2v-44vx-v55w (CVE-2026-139997) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:P/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@8.3.1 | SUPERSEDED_BY_748 |
| react-router@7.18.1 | GHSA-8wpx-2pj4-ggvx (CVE-2026-139999) | CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:P/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@8.3.1 | SUPERSEDED_BY_748 |
| react-router@7.18.1 | GHSA-mjj8-rxh9-q8f5 (CVE-2026-139994) | CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:N/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@7.18.4 | SUPERSEDED_BY_748 |
| react-router@7.18.1 | GHSA-qhgm-jj2j-75wj (CVE-2026-139996) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N | transitive | src import yok | FIX_AVAILABLE@8.5.1 | SUPERSEDED_BY_748 |
| react-router@7.18.1 | GHSA-qwww-vcr4-c8h2 | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:P/VC:N/VI:H/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@8.3.0 | SUPERSEDED_BY_748 |
| react-router@7.18.1 | GHSA-x8j4-g9rr-8j87 (CVE-2026-139998) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@8.3.1 | SUPERSEDED_BY_748 |
| dompurify@3.4.16 | GHSA-c6gr-qvv4-5v3f (CVE-2026-116802) | n/a | transitive | src import yok | FIX_AVAILABLE@3.4.17 | SUPERSEDED_BY_748 |
| dompurify@3.4.16 | GHSA-cg2g-xh64-v4q7 (CVE-2026-116804) | CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:P/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N | transitive | src import yok | FIX_AVAILABLE@3.4.17 | SUPERSEDED_BY_748 |
| dompurify@3.4.16 | GHSA-hrxw-jjj6-2g2j (CVE-2026-144292) | CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:P/VC:H/VI:H/VA:L/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@3.5.0 | SUPERSEDED_BY_748 |
| dompurify@3.4.16 | GHSA-mrv2-3pqr-j5jr (CVE-2026-116803) | CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:P/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N | transitive | src import yok | FIX_AVAILABLE@3.4.17 | SUPERSEDED_BY_748 |
| dompurify@3.4.16 | GHSA-qm7q-q8h9-jg8q (CVE-2026-140391) | CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N; CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:A/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N | transitive | src import yok | FIX_AVAILABLE@3.4.18 | SUPERSEDED_BY_748 |
| fast-uri@3.1.8 | GHSA-333x-w4r6-6crp (CVE-2026-110725) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@4.2.3 | SUPERSEDED_BY_748 |
| fast-uri@3.1.8 | GHSA-w74x-v6f9-j3xg (CVE-2026-110306) | CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@4.2.3 | SUPERSEDED_BY_748 |
| fast-uri@3.1.8 | GHSA-wjr9-j795-jxcr (CVE-2026-110180) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@4.2.3 | SUPERSEDED_BY_748 |
| fast-uri@3.1.8 | GHSA-xhq7-xmqj-769h (CVE-2026-110095) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@4.2.3 | SUPERSEDED_BY_748 |
| cross-spawn@7.0.6 | GHSA-ghv9-86vm-4v8m (CVE-2026-137199) | CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@6.0.7 | SUPERSEDED_BY_748 |
| cross-spawn@7.0.6 | GHSA-m6qr-m48x-3xhh (CVE-2026-137198) | CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:N/VI:H/VA:L/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@6.0.7 | SUPERSEDED_BY_748 |
| cross-spawn@7.0.6 | GHSA-w3gc-668g-rf8f (CVE-2026-137197) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H | transitive | src import yok | FIX_AVAILABLE@6.0.8 | SUPERSEDED_BY_748 |
| minimatch@11.0.5 | GHSA-c859-jr93-m5j4 (CVE-2026-140006) | CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:L/A:N | transitive | src import yok | FIX_AVAILABLE@11.0.8 | SUPERSEDED_BY_748 |
| minimatch@11.0.5 | GHSA-cf2h-pxjq-68xw (CVE-2026-140008) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@11.0.7 | SUPERSEDED_BY_748 |
| minimatch@11.0.5 | GHSA-hqmv-qgp3-jx75 (CVE-2026-140007) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:H | transitive | src import yok | FIX_AVAILABLE@11.0.8 | SUPERSEDED_BY_748 |
| @storybook/core@8.6.18 | GHSA-f2ph-cmg5-wxc8 (CVE-2026-114125) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:P/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H | transitive | src import yok | FIX_AVAILABLE@11.0.0-alpha.6 | SUPERSEDED_BY_748 |
| @storybook/core@8.6.18 | GHSA-px85-f4q5-jh77 (CVE-2026-114126) | CVSS:4.0/AV:A/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@11.0.0-alpha.6 | SUPERSEDED_BY_748 |
| storybook@8.6.18 | GHSA-f2ph-cmg5-wxc8 (CVE-2026-114125) | CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:P/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H | direct | src import yok | FIX_AVAILABLE@11.0.0-alpha.6 | SUPERSEDED_BY_748 |
| storybook@8.6.18 | GHSA-px85-f4q5-jh77 (CVE-2026-114126) | CVSS:4.0/AV:A/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N | direct | src import yok | FIX_AVAILABLE@11.0.0-alpha.6 | SUPERSEDED_BY_748 |
| body-parser@1.20.8 | GHSA-27r3-jxmh-p828 (CVE-2026-111181) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H | transitive | src import yok | FIX_AVAILABLE@1.20.9 | SUPERSEDED_BY_748 |
| follow-redirects@1.16.1 | GHSA-mrwp-f3q8-3g9p (CVE-2026-116689) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N; CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@1.16.2 | SUPERSEDED_BY_748 |
| postcss-selector-parser@6.1.4 | GHSA-rj75-hqrm-r3gf (CVE-2026-104844) | CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:H | transitive | src import yok | FIX_AVAILABLE@6.1.5 | SUPERSEDED_BY_748 |
| qs@6.16.0 | GHSA-6pq8-jhm2-2vcw (CVE-2026-110816) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L; CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N | transitive | src import yok | FIX_AVAILABLE@6.16.1 | SUPERSEDED_BY_748 |
| terser@5.51.2 | GHSA-6jpm-p5cq-9q44 (CVE-2026-140012) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N | transitive | src import yok | FIX_AVAILABLE@5.51.3 | SUPERSEDED_BY_748 |
| vite@6.4.4 | GHSA-8g5g-mxqh-grgj (CVE-2026-118662) | CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:L/VI:N/VA:N/SC:H/SI:N/SA:N | direct | src import yok | FIX_AVAILABLE@6.4.5 | SUPERSEDED_BY_748 |
| ws@8.22.0 | GHSA-37g9-w4hg-h9qr (CVE-2026-140009) | CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H | transitive | src import yok | FIX_AVAILABLE@8.23.0 | SUPERSEDED_BY_748 |
