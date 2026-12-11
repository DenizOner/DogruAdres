import { assertSafeSeedEnvironment } from "./seed"

/**
 * Production guard for the real-app acceptance seed (#751/#752).
 * This script provisions a known-credential Organization Owner, so it is
 * stricter than the demo seed: besides the shared production refusal it
 * requires an explicit test or development environment.
 */
export function assertRealappSeedEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  assertSafeSeedEnvironment(env)
  if (env.NODE_ENV !== "test" && env.NODE_ENV !== "development") {
    throw new Error("REFUSED: realapp seed requires NODE_ENV=test or NODE_ENV=development")
  }
}
