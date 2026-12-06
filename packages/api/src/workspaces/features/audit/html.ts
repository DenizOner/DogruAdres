// Kişisel konsol HTML parçası: audit.ts
export const htmlAudit: string = `  <section id="audit-timeline-section" class="da-card" hidden>
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
      <h3 class="da-card-header-title">Kuruluş Denetim Zaman Çizelgesi</h3>
    </div>
    <p class="da-muted-note">Projeksiyon durumu: Nihai tutarlılık (eventual), tamlık garantilenmemiştir.</p>
    <div class="da-action-row" style="margin-bottom:.75rem">
      <button id="audit-timeline-refresh" class="da-btn da-btn-sm" type="button">Zaman çizelgesini yenile</button>
    </div>
    <p id="audit-timeline-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="audit-timeline-entries" class="da-list-container"></div>
    <div style="margin-top:.75rem">
      <button id="audit-timeline-next" class="da-btn da-btn-sm" type="button" hidden>Sonraki sayfa</button>
    </div>
  </section>
`;
