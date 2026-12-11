// Test-only helper. Production code never imports this file; the planner's
// public module surface exposes no minter. Tests mint API-verified proofs
// through the internal boundary in verified-proof.mjs.
export { mintVerifiedProof as mintVerifiedProofForTest } from "./verified-proof.mjs";
