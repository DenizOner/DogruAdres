const path = require("node:path");
const baseConfig = require("../../packages/api/jest.unit-only.config.js");

module.exports = {
  ...baseConfig,
  rootDir: path.resolve(__dirname, "../../packages/api"),
  testMatch: [
    "<rootDir>/src/modules/dogruadres-access/__tests__/session-policy.unit.spec.[jt]s",
    "<rootDir>/src/modules/dogruadres-access/__tests__/security.unit.spec.[jt]s",
    "<rootDir>/src/modules/dogruadres-vehicle/__tests__/validation.unit.spec.[jt]s",
    "<rootDir>/src/modules/dogruadres-vehicle/__tests__/audit-envelope.unit.spec.[jt]s",
    "<rootDir>/src/modules/dogruadres-vehicle/__tests__/service.unit.spec.[jt]s",
  ],
};
