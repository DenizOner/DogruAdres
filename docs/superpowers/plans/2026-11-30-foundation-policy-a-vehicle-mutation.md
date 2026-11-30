# Foundation Policy A — Vehicle Mutation Entegrasyon Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ADR-0007 Policy A — Vehicle POST/PATCH/DELETE mutasyonlarını Foundation'ın tutarlı yetkilendirme kararıyla entegre ederek 503 kapısını kaldırmak.

**Architecture:**
Policy A: Vehicle kilitleme/okuma (FOR UPDATE) SONRASI, Vehicle yazımından ÖNCE, Foundation'ın aynı request bağlamından `personalOrganizations` ile alınan doğrulanmış karar `VerifiedMutation` nesnesine dönüştürülür ve `VehicleAuthorizationAdapter` aracılığıyla servis katmanına iletilir. Cross-module EntityManager yok; adapter route handler'da zaten doğrulanmış kararı taşır. nativeIngress allowlist'e POST /organization/vehicles ve PATCH/DELETE /organization/vehicles/:id eklenir.

**Tech Stack:** TypeScript, Medusa v2, PostgreSQL 16, Jest

**Spec:** Issue #35 (ADR-0007), issue #221 (Vehicle MVP kapısı), packages/api/src/api/organization/vehicles/route.ts, packages/api/src/modules/dogruadres-vehicle/service.ts

## Global Constraints
- Sadece DoğruAdres-owned kod; Mercur/Medusa core dokunulmaz.
- Paid API, subscription yok (issue #211).
- Vehicle owner ve admin oluşturabilir/güncelleyebilir; sadece owner silebilir.
- Cross-module EntityManager, Foundation servis çağrısı veya Vehicle dışı transaction paylaşımı yok.
- Her mutasyonda aynı Vehicle transaction'ında kaynak audit + durable outbox (service katmanında mevcut).
- nativeIngress allowlist güncellenmeden POST/PATCH/DELETE bloke kalır (401).

## Review Focus
1. `personalOrganizations` sonrası adapter kurulmadan adapter çağrılırsa `VEHICLE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED` hatası — adapter set edilmeden çağrı yapılamamalı
2. Farklı organizasyon ID'li actor ile çağrı: `actor.organizationId !== organizationId` → `VEHICLE_ACCESS_DENIED`
3. Vehicle kilitleme sonrası session expire: adapter iletilen karar snapshot'ı; ADR-0007'ye göre izin verilen örtüşme
4. `member` rolü DELETE denemesi: service satır 66'da reddeder → 403
5. CSRF/Origin olmadan POST: nativeIngress `trustedOrigin` kontrolü olmadığından CSRF mevcut route'ta zorunlu değil — bu bilinçli tasarım; gelecekte eklenebilir

---

### Task 1: Vehicle Route — POST/PATCH/DELETE Policy A entegrasyonu

**Files:**
- Modify: `packages/api/src/api/organization/vehicles/route.ts`
- Modify: `packages/api/src/api/personal/security.ts` (nativeIngress allowlist)
- Modify: `packages/api/src/api/organization/__tests__/organization-vehicles-route.unit.spec.ts`

**Interfaces:**
- Consumes: `access(req).personalOrganizations(token, orgParam)` → `{ person_id, organizations: [{ id, role, membership_id }] }`
- Consumes: `VehicleModuleService.createVehicle / updateVehicle / deleteVehicle / setAuthorizationAdapter`
- Produces: Route-inline `VehicleAuthorizationAdapter` — closure üzerinden doğrulanmış kararı iletir

- [ ] **Step 1: Yeni testleri yaz (failing)**

`organization-vehicles-route.unit.spec.ts`'e yeni describe blokları ekle:
- `POST /organization/vehicles` için: 503 yokluğu (artık 503 döndürmemeli), 400 (eksik org param), 403 (null session), 201 (başarı), 400 (VehicleInputError)
- `PATCH /organization/vehicles/:id` için: 400 (eksik vehicleId), 404 (bulunamadı), 200 (başarı)
- `DELETE /organization/vehicles/:id` için: 400 (eksik vehicleId), 404 (bulunamadı), 204 (başarı), 403 (member rolü)

- [ ] **Step 2: Testleri çalıştır, FAIL doğrula**

```
cd d:\DogruAdres\packages\api && npx jest --testPathPattern="organization-vehicles-route" --no-coverage 2>&1 | Select-Object -Last 30
```
Expected: Yeni testler FAIL (POST şu an 503 döndürüyor)

- [ ] **Step 3: Route handler'ı güncelle** (`packages/api/src/api/organization/vehicles/route.ts`)

POST: enabled() → org param doğrula → personalOrganizations → 403 fail-closed → body al → adapter set et → createVehicle → 201
PATCH: enabled() → org param → vehicleId param → personalOrganizations → 403 → body al → adapter set et → updateVehicle → 200
DELETE: enabled() → org param → vehicleId param → personalOrganizations → 403 → adapter set et → deleteVehicle → 204

Adapter implementasyonu (closure):
```typescript
const adapter = async (_operation: Operation, orgId: string) => {
  if (orgId !== activeOrg.id) throw new Error("VEHICLE_ACCESS_DENIED")
  return {
    organizationId: activeOrg.id,
    personId: orgDecision.person_id,
    actorType: s.actor_type, // session'dan
    actorId: s.actor_id,     // session'dan
    role: activeOrg.role as "owner" | "admin" | "member",
  }
}
vehicleService.setAuthorizationAdapter(adapter)
```

**Not:** `actor_type` ve `actor_id` için `personalOrganizations` dönüşünü genişletmek veya session'ı ayrıca çekmek gerekebilir. Mevcut `personalOrganizations` sadece `{ person_id, organizations: [{ id, role, membership_id }] }` döndürüyor. `actor_type`/`actor_id` için `personalSession` veya service'in `personalOrganizations`'ı genişletmesi gerekiyor.

- [ ] **Step 4: Access service — `personalOrganizations` dönüşünü genişlet**

`packages/api/src/modules/dogruadres-access/service.ts` satır 752-768 ve satır 770-773:
Dönüş tipine `actor_type` ve `actor_id` ekle. `IdentitySessions.organizations()` zaten session'ı biliyor; `person_id` dönüyor. `actor_type` ve `actor_id` için session'dan alma veya ayrı bir metod gerekebilir.

Alternatif: Route handler'da `personalOrganizations` ile `personalSession` iki ayrı çağrı yapmak yerine service katmanı `actor_type`/`actor_id`'yi de döndürecek şekilde genişlet.

- [ ] **Step 5: nativeIngress allowlist güncelle**

`packages/api/src/api/personal/security.ts` satır ~100'de mevcut:
```
(path === "/organization/vehicles" && req.method === "GET") ||
```
Bunu şunlarla değiştir:
```
(path === "/organization/vehicles" && ["GET", "POST"].includes(req.method)) ||
(/^\/organization\/vehicles\/[A-Za-z0-9_-]{1,100}$/.test(path) && ["PATCH", "DELETE"].includes(req.method)) ||
```

- [ ] **Step 6: Testleri çalıştır, PASS doğrula**

```
cd d:\DogruAdres\packages\api && npx jest --testPathPattern="organization-vehicles-route|organization-vehicles-ingress" --no-coverage 2>&1 | Select-Object -Last 40
```

- [ ] **Step 7: Mevcut 503 test bloğunu kaldır/güncelle**

`organization-vehicles-route.unit.spec.ts`'teki "mutation gate closed (Policy A pending)" describe bloğunu kaldır — artık 503 değil, gerçek davranış test ediliyor.

- [ ] **Step 8: Tüm API testlerini çalıştır**

```
cd d:\DogruAdres\packages\api && npx jest --no-coverage 2>&1 | Select-Object -Last 40
```
Expected: Tüm mevcut testler PASS + yeni testler PASS

- [ ] **Step 9: Commit**

```bash
git checkout -b feat/foundation-policy-a-vehicle-mutation
git add packages/api/src/api/organization/vehicles/route.ts
git add packages/api/src/api/personal/security.ts
git add packages/api/src/modules/dogruadres-access/service.ts
git add packages/api/src/api/organization/__tests__/organization-vehicles-route.unit.spec.ts
git commit -m "feat(vehicle): Foundation Policy A entegrasyonu — Vehicle mutasyon kapısını aç (#35, #221)"
```

---

### Task 2: CI Doğrulama ve Bağımsız Review

**Files:**
- Read: CI workflow sonuçları, PR durumu

- [ ] **Step 1: PR aç**

```bash
gh pr create --title "feat(vehicle): Foundation Policy A entegrasyonu — Vehicle mutasyon kapısını aç" \
  --body "ADR-0007 Policy A: Vehicle POST/PATCH/DELETE mutasyonları Foundation tutarlı yetkilendirme kararıyla entegre edildi. 503 geçici kapısı kaldırıldı. Closes #221, ref #35" \
  --base main --draft
```

- [ ] **Step 2: Pre-flight kontroller**

PR-READY-01..06 kontrolleri

- [ ] **Step 3: Bağımsız Denetçi review**

Denetçi Subagent → REVIEW-PROVENANCE-v1 PASS

- [ ] **Step 4: Merge**

Tüm kapılar GREEN → `gh pr merge --squash --delete-branch=false`
