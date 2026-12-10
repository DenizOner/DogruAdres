/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular-dependencies",
      severity: "error",
      comment: "Circular dependencies break modular boundaries and cause subtle initialization bugs.",
      from: {
        path: "^(packages/api/src|apps/[^/]+/src)",
        pathNot: "__tests__|\\.spec\\.|\\.test\\.",
      },
      to: {
        circular: true,
      },
    },
    {
      name: "no-modules-importing-api-or-workspaces",
      severity: "error",
      comment: "ADR-0005/0006: Domain modules must not depend on HTTP route handlers or UI workspaces.",
      from: {
        path: "^packages/api/src/modules/",
        pathNot: "__tests__|\\.spec\\.|\\.test\\.",
      },
      to: {
        path: "^packages/api/src/(api|workspaces)/",
      },
    },
    {
      name: "no-infrastructure-importing-api-or-workspaces",
      severity: "error",
      comment: "Infrastructure layer must not depend on HTTP routes or UI workspaces.",
      from: {
        path: "^packages/api/src/infrastructure/",
        pathNot: "__tests__|\\.spec\\.|\\.test\\.",
      },
      to: {
        path: "^packages/api/src/(api|workspaces)/",
      },
    },
    {
      name: "no-cross-domain-module-direct-imports",
      // Promoted warn -> error 2026-12-09 (Codex P2, PR #730): warnings are
      // errors under repository policy, and the ratchet only gates errors.
      // The 6 pre-existing violations were resolved 2026-12-09 (#734 D2):
      // delivery-policy generics moved to dogruadres-audit-index, the
      // notification provider now uses a structural config-source type, and
      // the single remaining exception below is deliberate and narrow.
      severity: "error",
      comment: "ADR-0005/0006: Modules should coordinate via workflows/links, not direct cross-module internals (dogruadres-audit-index is shared audit sink). Narrow exception: dogruadres-access/notifications/smtp/smtp-client.ts is Foundation-owned SSRF-guarded transport shared by the notification provider, jobs and API routes; duplicating it would diverge transport security controls.",
      from: {
        path: "^packages/api/src/modules/([^/]+)/",
        pathNot: "__tests__|\\.spec\\.|\\.test\\.",
      },
      to: {
        path: "^packages/api/src/modules/(?!$1/|dogruadres-audit-index/)",
        pathNot: "__tests__|\\.spec\\.|\\.test\\.|^packages/api/src/modules/dogruadres-access/notifications/smtp/smtp-client\\.ts$",
      },
    },
    {
      // Source-scoped companion to the smtp-client target exception above
      // (#734 D2, Denetci F2): only the notification-smtp provider module
      // (and the owning access module itself) may import the Foundation
      // SSRF-guarded transport; every other module importing it fails.
      name: "smtp-client-only-via-notification-provider",
      severity: "error",
      comment: "Only notification-smtp (provider) and dogruadres-access itself may import notifications/smtp/smtp-client.ts; other modules go through workflows/providers, not the transport directly.",
      from: {
        path: "^packages/api/src/modules/(?!notification-smtp/|dogruadres-access/)",
        pathNot: "__tests__|\\.spec\\.|\\.test\\.",
      },
      to: {
        path: "^packages/api/src/modules/dogruadres-access/notifications/smtp/smtp-client\\.ts$",
      },
    },
    {
      name: "no-apps-importing-api-internals",
      severity: "error",
      comment: "Frontend apps (admin, vendor, storefront) must not import backend source internals directly.",
      from: {
        path: "^apps/[^/]+/src/",
      },
      to: {
        path: "^packages/api/src/",
      },
    },
    {
      name: "no-product-source-importing-quality-harness",
      severity: "error",
      comment: "Production source must never import test/quality harness scripts.",
      from: {
        path: "^(packages/api/src|apps/[^/]+/src)/",
        pathNot: "__tests__|\\.spec\\.|\\.test\\.",
      },
      to: {
        path: "^quality/",
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules|\\.medusa|\\.next|dist",
    },
    tsPreCompilationDeps: false,
    tsConfig: {
      fileName: "packages/api/tsconfig.json",
    },
    enhancedResolveOptions: {
      // Without extensions, extensionless relative imports (the codebase
      // style, e.g. "../service") stay unresolved ("../../x") and every
      // repo-path rule below silently never fires. Verified locally:
      // 16/16 relative imports in dogruadres-vehicle were couldNotResolve
      // before this list was added.
      extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"],
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      mainFields: ["module", "main", "types", "typings"],
    },
    reporterOptions: {
      dot: {
        collapsePattern: "node_modules/(@[^/]+/[^/]+|[^/]+)",
      },
    },
  },
};
