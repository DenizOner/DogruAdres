const path = require("node:path");
const baseConfig = require("../../packages/api/jest.unit-only.config.js");

module.exports = {
  ...baseConfig,
  rootDir: path.resolve(__dirname, "../../packages/api"),
  testMatch: [
    "<rootDir>/src/modules/dogruadres-access/**/__tests__/**/*.unit.spec.[jt]s",
    "<rootDir>/src/modules/dogruadres-vehicle/**/__tests__/**/*.unit.spec.[jt]s",
  ],
};
