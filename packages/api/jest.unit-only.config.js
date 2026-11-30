/**
 * Minimal Jest config for running unit tests in isolation.
 * Skips loadEnv and MikroORM setupFiles that cause slow startup on Windows.
 * Used only for local unit test execution; CI uses the main jest.config.js.
 */
module.exports = {
  transform: {
    "^.+\\.[jt]s$": [
      "@swc/jest",
      {
        jsc: {
          parser: { syntax: "typescript", decorators: true },
          target: "es2021",
        },
      },
    ],
  },
  testEnvironment: "node",
  transformIgnorePatterns: [
    "/node_modules/",
  ],
  moduleFileExtensions: ["js", "ts", "json"],
  modulePathIgnorePatterns: ["dist/", "<rootDir>/.medusa/"],
  testMatch: ["**/src/**/__tests__/**/*.unit.spec.[jt]s"],
  // No setupFiles — unit tests do not need loadEnv or MikroORM
};
