// Sıkıştırılmış konsol CSS stilleri (WCAG 2.2 ve responsive UI kuralları)
export const consoleStyles: string = `  :root{color-scheme:light;--ink:#243247;--muted:#506079;--line:#d6dfea;--accent:#1453a3;--error:#ba1a1a;--error-bg:#ffdad6;--error-text:#93000a;--success:#1a6a1a;--success-bg:#d4edda;--warn:#7a5a00;--warn-bg:#fdf4d7;--focus-ring:#4c91e5;--focus-offset:3px;--inv-border:#c1c6d4;--inv-bg:#f9f9ff;--inv-heading:#004e99;--inv-mismatch-border:#ba1a1a;--inv-card-border:#bfd5ff;--inv-btn-bg:#0e66c2;--surface:#ffffff;--surface-alt:#f6f8fb}
  html[data-theme="dark"]{color-scheme:dark;--ink:#e5edf7;--muted:#9fb0c7;--line:#2d3c52;--accent:#66a3ff;--surface:#162030;--surface-alt:#0f1723}
  html[data-theme="dark"] body{background:var(--surface-alt);color:var(--ink)}
  html[data-theme="dark"] #login,html[data-theme="dark"] #challenge,html[data-theme="dark"] #notification-panel,html[data-theme="dark"] #workspace>form,html[data-theme="dark"] #workspace>div,html[data-theme="dark"] #workspace>p,html[data-theme="dark"] #workspace>button,html[data-theme="dark"] #workspace>section,html[data-theme="dark"] #verification-status,html[data-theme="dark"] #company-launcher-panel{background:var(--surface);border-color:var(--line);color:var(--ink)}
  html[data-theme="dark"] input,html[data-theme="dark"] select{background:#0f1723;border-color:var(--line);color:var(--ink)}
  html[data-theme="dark"] button{background:#1f2d42;border-color:#354a68;color:#d6e6ff}
  *{box-sizing:border-box}
  [hidden]{display:none!important}
  .da-collapsed-section{display:none!important}
  body{margin:0;padding:0 1rem 3rem;background:#f6f8fb;color:var(--ink);font:16px/1.5 system-ui,-apple-system,sans-serif}
  body>#personal-header,body>p,body>#status,body>form,body>#workspace,main,main>p,main>#status,main>form,main>#workspace{max-width:60rem;margin-left:auto;margin-right:auto}
  main{outline:none}
  #personal-header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem;margin-top:2.5rem;margin-bottom:.1rem}
  #personal-header h1{margin:0;font-size:clamp(1.8rem,4vw,2.5rem)}
  body>p,main>p:first-child{margin-top:.15rem;color:var(--muted)}
  #status{min-height:2.5rem;margin-top:1rem;margin-bottom:1rem;padding:.65rem 1rem;border-left:3px solid var(--accent);background:#eaf1fa;border-radius:.35rem}
  #login,#challenge{max-width:30rem;margin-top:1.25rem;padding:1.25rem;border:1px solid var(--line);border-radius:1rem;background:white}
  #login .da-help-text{margin:.5rem 0 0;font-size:.875rem;font-weight:400;color:var(--muted);text-align:center}
  #login .da-help-text a{color:var(--accent)}
  #notification-panel{max-width:60rem;margin:1rem auto;padding:1rem;border:1px solid var(--line);border-radius:.9rem;background:white;scroll-padding-top:4rem}
  #notification-list{padding-left:1.5rem;overflow-wrap:anywhere}
  #notification-list li{margin-bottom:1.5rem}
  #personal-header>div{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end}
  #workspace{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;align-items:start}
  #workspace>h2{grid-column:1/-1;margin:1.5rem 0 0;font-size:1.4rem}
  #workspace>h2+p{grid-column:1/-1;margin:0;color:var(--muted)}
  #workspace>p:first-child,#workspace>#organizations,#workspace>#memberships,#workspace>#bindings,#workspace>#mfa-info,#workspace>section{grid-column:1/-1}
  #workspace>:not(h2):not(h2+p){min-width:0}
  #workspace>form,#workspace>div,#workspace>pre,#workspace>p,#workspace>button,#workspace>section{margin:0;padding:1rem;border:1px solid var(--line);border-radius:.9rem;background:white}
  form{display:grid;gap:.8rem}
  label{display:grid;gap:.3rem;font-size:.95rem;font-weight:600}
  input,select,button{font:inherit;max-width:100%;border-radius:.5rem}
  input,select{width:100%;min-height:2.75rem;padding:.55rem .7rem;border:1px solid #9aa9bd;background:white;color:var(--ink)}
  button{min-height:2.75rem;padding:.55rem .9rem;border:1px solid #b1c2d8;background:#edf3fb;color:#153f77;cursor:pointer;overflow-wrap:anywhere}
  button:hover:not(:disabled){background:#dfeafa}
  button:disabled{opacity:.58;cursor:not-allowed}
  button:focus-visible,input:focus-visible,select:focus-visible,details>summary:focus-visible,a:focus-visible{outline:3px solid var(--focus-ring);outline-offset:var(--focus-offset)}
  details>summary{cursor:pointer;border-radius:.35rem}
  #organizations button,#memberships button,#bindings button{margin:.35rem .4rem .35rem 0}
  #bindings p,#memberships p{overflow-wrap:anywhere;padding:.4rem 0;margin:.3rem 0;border-bottom:1px solid var(--line)}
  pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace}
  #workspace>pre{background:#f0f4fa}
  #verification-status{grid-column:1/-1;padding:1rem;border:1px solid var(--line);border-radius:.9rem;background:white}
  #verification-status h2{font-size:1.2rem;margin:0 0 .5rem}
  #verification-status p{margin:.4rem 0;overflow-wrap:anywhere}
  #company-launcher-panel{grid-column:1/-1;padding:1rem;border:1px solid var(--line);border-radius:.9rem;background:white}
  #company-launcher-list{list-style:none;padding:0;margin:1rem 0;display:grid;gap:.75rem}
  #company-launcher-list>li{padding:.75rem 1rem;border:1px solid var(--line);border-radius:.6rem;background:#f9fafb;display:grid;gap:.5rem}
  #company-launcher-list>li>div{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;justify-content:space-between}
  #company-launcher-list>li button{min-height:2.25rem;padding:.35rem .7rem;font-size:.875rem}
  #company-launcher-list .da-company-drag-handle{touch-action:none;user-select:none;cursor:grab;min-width:44px;min-height:44px}
  #company-launcher-list .da-company-drag-handle[aria-pressed="true"]{cursor:grabbing}
  #company-launcher-list .da-company-position,#company-launcher-list .da-company-position-choices button{min-width:44px;min-height:44px}
  #company-launcher-list .da-company-position-choices[hidden]{display:none}
  #company-launcher-list .da-company-position-choices:not([hidden]){display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-start}
  #company-launcher-list>li.da-company-moving{outline:2px dashed currentColor;outline-offset:-3px}
  #company-launcher-list>li.da-company-drop-target{outline:3px solid currentColor;outline-offset:-3px}
  #platform-launcher-panel{grid-column:1/-1;padding:1rem;border:1px solid var(--line);border-radius:.9rem;background:white}
  #platform-launcher-list{list-style:none;padding:0;margin:1rem 0;display:grid;gap:.75rem}
  #platform-launcher-list>li{padding:.75rem 1rem;border:1px solid var(--line);border-radius:.6rem;background:#f9fafb;display:grid;gap:.5rem}
  #platform-launcher-list>li>div{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;justify-content:space-between}
  #platform-launcher-list>li button{min-height:2.25rem;padding:.35rem .7rem;font-size:.875rem}
  #organization-document-section{margin-top:1rem;padding:1rem;border:1px solid var(--line);border-radius:.6rem;background:#fff}
  #organization-document-dropzone{padding:1rem;border:2px dashed #9aa9bd;border-radius:.5rem;background:#f8fafc;text-align:center}
  #organization-document-dropzone:focus-within{border-color:var(--focus-ring)}
  fieldset{border:1px solid var(--line);border-radius:.6rem;padding:1rem} fieldset label{display:flex;align-items:center;gap:.65rem;margin:.5rem 0} input[type=radio],input[type=checkbox]{width:auto;min-height:auto}
  .da-invitation-section{margin-bottom:1.5rem;padding:1.25rem;border:1px solid var(--inv-border);border-radius:.75rem;background:var(--inv-bg)}
  .da-invitation-section h2{margin-top:0;color:var(--inv-heading)}
  .da-mismatch-banner{padding:.875rem 1.125rem;background:var(--error-bg);border:1px solid var(--inv-mismatch-border);border-radius:.5rem;margin-bottom:1rem}
  .da-mismatch-banner p{color:var(--error-text);font-weight:600;margin:0;font-size:.875rem}
  .da-invitation-card{padding:1.125rem;border:1px solid var(--inv-card-border);border-radius:.5rem;background:#fff}
  .da-invitation-card .da-card-title{margin:0 0 .5rem;font-size:.9375rem;font-weight:600;color:#191c21}
  .da-invitation-card .da-card-desc{margin:0 0 1rem;font-size:.8125rem;color:#414752}
  .da-invitation-card .da-card-result{margin-top:.75rem;font-size:.8125rem;font-weight:500}
  .da-invitation-btn{min-height:2.75rem;padding:.625rem 1.25rem;background:var(--inv-btn-bg);color:#fff;border:none;border-radius:.375rem;font-weight:600;cursor:pointer;font:inherit}
  .da-invitation-btn:hover:not(:disabled){background:#0a52a3}
  .da-invitation-btn:focus-visible{outline:3px solid var(--focus-ring);outline-offset:var(--focus-offset)}
  .da-skip-link{position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden}
  .da-skip-link:focus{position:fixed;left:1rem;top:1rem;width:auto;height:auto;padding:.65rem 1rem;background:#0e66c2;color:#fff;font-weight:600;border-radius:.5rem;z-index:100;text-decoration:none}
  @media(max-width:700px){body{padding:0 .75rem 2rem}#personal-header{margin-top:1.5rem}#workspace{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:320px){body{padding:0 .5rem 2rem}}
  @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto;transition:none!important;animation:none!important}}
  /* ── DoğruAdres design-system utility classes (da-*) ── */
  .da-card{max-width:60rem;margin:1.25rem auto 0;padding:1.25rem 1.5rem;border:1px solid var(--line);border-radius:1rem;background:#fff}
  .da-card-inset{margin:0;border-radius:.75rem;background:#f8fafd}
  .da-card-warn{border-color:#e0b84a;background:#fffdf0}
  .da-card-compact{padding:.75rem 1rem}
  .da-card-header{display:flex;align-items:center;gap:.625rem;margin-bottom:.875rem}
  .da-card-header-icon{flex-shrink:0;color:var(--accent)}
  .da-card-header-title{margin:0;font-size:1.1rem;font-weight:700;line-height:1.3;color:var(--ink)}
  .da-section-heading-row{max-width:60rem;margin:1.75rem auto .5rem;display:flex;align-items:baseline;gap:1rem}
  .da-section-heading-row h2{margin:0;font-size:1.3rem;font-weight:700}
  .da-section-subheading{margin:.75rem 0 .4rem;font-size:1rem;font-weight:600;color:var(--ink)}
  .da-muted-note{margin:.25rem 0 .75rem;font-size:.875rem;color:var(--muted);line-height:1.55}
  .da-hint{margin:.25rem 0;font-size:.8125rem;color:var(--muted)}
  .da-status-text{margin:.4rem 0;font-size:.9rem;font-weight:500;overflow-wrap:anywhere}
  .da-info-box{padding:.75rem 1rem;background:#eaf1fa;border-left:3px solid var(--accent);border-radius:.4rem;font-size:.875rem}
  .da-action-row{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
  .da-list-container{overflow-wrap:anywhere}
  .da-item-list{padding-left:1.5rem;overflow-wrap:anywhere}
  .da-pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;background:#f0f4fa;padding:.75rem;border-radius:.5rem;margin:.5rem 0}
  .da-launcher-list{list-style:none;padding:0;margin:.75rem 0;display:grid;gap:.75rem}
  .da-launcher-list>li{padding:.75rem 1rem;border:1px solid var(--line);border-radius:.6rem;background:#f9fafb;display:grid;gap:.5rem}
  .da-launcher-list>li>div{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;justify-content:space-between}
  .da-form{display:grid;gap:.8rem}
  .da-form-inline{display:flex;flex-wrap:wrap;gap:.5rem;align-items:flex-end}
  .da-label{display:grid;gap:.3rem;font-size:.95rem;font-weight:600}
  .da-label-inline{flex:1;min-width:200px}
  .da-input{width:100%;min-height:2.75rem;padding:.55rem .7rem;border:1px solid #9aa9bd;border-radius:.5rem;background:white;color:var(--ink);font:inherit}
  .da-input:focus-visible{outline:3px solid var(--focus-ring);outline-offset:var(--focus-offset)}
  .da-textarea{width:100%;padding:.55rem .7rem;border:1px solid #9aa9bd;border-radius:.5rem;background:white;color:var(--ink);font:inherit;resize:vertical}
  .da-textarea:focus-visible{outline:3px solid var(--focus-ring);outline-offset:var(--focus-offset)}
  .da-btn{min-height:2.75rem;padding:.55rem .9rem;border:1px solid #b1c2d8;background:#edf3fb;color:#153f77;border-radius:.5rem;cursor:pointer;font:inherit;overflow-wrap:anywhere}
  .da-btn:hover:not(:disabled){background:#dfeafa}
  .da-btn:disabled{opacity:.58;cursor:not-allowed}
  .da-btn:focus-visible{outline:3px solid var(--focus-ring);outline-offset:var(--focus-offset)}
  .da-btn-primary{background:var(--inv-btn-bg);color:#fff;border-color:#0a52a3}
  .da-btn-primary:hover:not(:disabled){background:#0a52a3}
  .da-btn-danger{background:#ba1a1a;color:#fff;border-color:#93000a}
  .da-btn-danger:hover:not(:disabled){background:#93000a}
  .da-btn-sm{min-height:2.25rem;padding:.35rem .7rem;font-size:.875rem}
  .da-fieldset{border:1px solid var(--line);border-radius:.6rem;padding:.875rem 1rem}
  .da-fieldset-warn{border-color:#e0b84a;background:#fffdf0}
  .da-fieldset-legend{font-size:.9rem;font-weight:600;padding:0 .25rem}
  .da-checkbox-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:.4rem}
  .da-checkbox-label{display:flex!important;align-items:center;gap:.6rem;font-weight:400!important;cursor:pointer}
  .da-checkbox-warn{color:var(--warn)}
  .da-dropzone{padding:1.5rem;border:2px dashed #9aa9bd;border-radius:.6rem;background:#f8fafc;text-align:center;position:relative;display:grid;gap:.75rem;justify-items:center}
  .da-dropzone:focus-within{border-color:var(--focus-ring)}
  .da-badge{display:inline-block;padding:.15rem .6rem;border-radius:999px;font-size:.75rem;font-weight:600;letter-spacing:.03em;vertical-align:middle}
  .da-badge-blue{background:#dbeafe;color:#1d4ed8}
  .da-badge-green{background:#dcfce7;color:#15803d}
  .da-badge-orange{background:#ffedd5;color:#c2410c}
  .da-badge-red{background:#fce7f3;color:#be123c}
  @media(max-width:700px){.da-card{padding:.875rem 1rem}.da-checkbox-grid{grid-template-columns:1fr}}
  /* ── Org application step indicator ── */
  .da-steps{display:flex;gap:0;list-style:none;padding:0;margin:.75rem 0 1.25rem;counter-reset:step}
  .da-steps li{flex:1;position:relative;padding:.5rem .75rem .5rem 2.25rem;font-size:.8rem;font-weight:600;color:var(--muted);background:#f6f8fb;border:1px solid var(--line);border-right:none}
  .da-steps li:last-child{border-right:1px solid var(--line);border-radius:0 .4rem .4rem 0}
  .da-steps li:first-child{border-radius:.4rem 0 0 .4rem}
  .da-steps li::before{content:counter(step);counter-increment:step;position:absolute;left:.6rem;top:50%;transform:translateY(-50%);width:1.4rem;height:1.4rem;border-radius:50%;background:var(--line);color:var(--muted);display:flex;align-items:center;justify-content:center;font-size:.75rem;font-weight:700}
  .da-steps li[aria-current=step]{color:var(--ink);background:#eaf1fa;border-color:var(--accent)}
  .da-steps li[aria-current=step]::before{background:var(--accent);color:#fff}
  .da-steps li[data-done=true]{color:var(--success);background:#f0faf0;border-color:#a8d5a2}
  .da-steps li[data-done=true]::before{background:var(--success);color:#fff;content:"✓"}`;
