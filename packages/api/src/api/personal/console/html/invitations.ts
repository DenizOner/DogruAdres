// Kişisel konsol HTML parçası: invitations.ts
export const htmlInvitations: string = `  <section id="invitation-section" class="da-invitation-section" hidden>
    <div class="da-card" style="max-width:520px;margin:2rem auto">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        <h2 class="da-card-header-title">Kuruluş Üyelik Daveti</h2>
      </div>
      <div id="invitation-mismatch-banner" class="da-mismatch-banner" hidden role="alert">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        <p id="invitation-mismatch-text">Bu bağlantıyla mevcut oturumda devam edilemiyor. Uygun hesapla giriş yapın veya yeni davet isteyin.</p>
      </div>
      <div id="invitation-card" class="da-invitation-card" hidden>
        <p class="da-card-title">DoğruAdres Kuruluş Üyeliği</p>
        <p class="da-card-desc">Size iletilen davet bağlantısı üzerinden kuruluş üyeliğinizi onaylayabilirsiniz. Üyelik işlemi yalnızca davetin tanımlandığı doğrulanmış hesapla tamamlanabilir.</p>
        <button id="accept-invitation-btn" class="da-invitation-btn" type="button">Daveti Onayla ve Katıl</button>
        <p id="invitation-result" class="da-card-result" role="status" aria-live="polite"></p>
      </div>
    </div>
  </section>
`;
