/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: "npm",
  testRunner: "jest",
  jest: {
    projectType: "custom",
    configFile: "quality/mutation/jest.stryker.config.cjs",
    enableFindRelatedTests: true,
  },
  checkers: [],
  mutate: [
    "packages/api/src/modules/dogruadres-access/sessions/session-policy.ts",
    "packages/api/src/modules/dogruadres-vehicle/validation.ts",
    "packages/api/src/modules/dogruadres-vehicle/service.ts",
    "packages/api/src/modules/dogruadres-vehicle/audit-envelope.ts",
    "!**/__tests__/**",
    "!**/*.spec.ts",
    "!**/*.test.ts",
  ],
  ignoreStatic: true,
  reporters: ["clear-text", "json"],
  jsonReporter: {
    fileName: process.env.STRYKER_REPORT_PATH || "stryker-report.json",
  },
  thresholds: {
    high: 80,
    low: 60,
    break: 50,
  },
  concurrency: 4,
  timeoutMS: 15000,
  tempDirName: ".stryker-tmp-ci",
  cleanTempDir: "always",
};
