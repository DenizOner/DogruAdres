// Unit tests do not need dotenv/ORM bootstrap. Keep the same diagnostics
// transformer, reporter and assertion adapter; only omit integration setup.
const isUnitTestRun = process.env.TEST_TYPE === "unit";
if (!isUnitTestRun) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest config is synchronous CommonJS.
  const { loadEnv } = require("@medusajs/framework/utils");
  loadEnv("test", process.cwd());
}

module.exports = {
  transform: {
    "node_modules[\\\\/].*core-flows[\\\\/]dist[\\\\/](cart|order|payment)[\\\\/].*\\.js$":
      "@mercurjs/core/patches/jest-transformer",
    "^.+\\.[jt]s$": [
      "<rootDir>/../../quality/testing/jest-diagnostics-transformer.cjs",
      {
        jsc: {
          parser: { syntax: "typescript", decorators: true },
          target: "es2021",
        },
      },
    ],
  },
  testEnvironment: "node",
  reporters: ["default", "<rootDir>/../../quality/testing/jest-diagnostics-reporter.cjs"],
  setupFilesAfterEnv: ["<rootDir>/../../quality/testing/jest-diagnostics-setup.cjs"],
  transformIgnorePatterns: [
    "/node_modules/(?!.*core-flows[\\\\/]dist[\\\\/](cart|order|payment)[\\\\/]|(?:.*[\\\\/])?(htmlparser2|domhandler|domutils|domelementtype|dom-serializer|entities)[\\\\/]dist[\\\\/])",
  ],
  moduleFileExtensions: ["js", "ts", "json"],
  modulePathIgnorePatterns: ["dist/", "<rootDir>/.medusa/"],
  setupFiles: isUnitTestRun ? [] : ["./integration-tests/setup.js"],
};

if (process.env.TEST_TYPE === "integration:http") {
  module.exports.testMatch = ["**/integration-tests/http/*.spec.[jt]s"];
} else if (process.env.TEST_TYPE === "integration:modules") {
  module.exports.testMatch = ["**/src/modules/*/__tests__/**/*.[jt]s"];
} else if (process.env.TEST_TYPE === "unit") {
  module.exports.testMatch = ["**/src/**/__tests__/**/*.unit.spec.[jt]s"];
}
