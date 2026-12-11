// Internal REUSED verification boundary. The Symbol-keyed marker can only be
// minted by code importing this module; caller-supplied JSON (parsed from
// files/env/API payloads) cannot reproduce it through spread/JSON/clone.
// Production entry points of ci-impact-plan.mjs do not re-export the minter.
export const VERIFIED_PROOF = Symbol("ci-impact-plan:api-verified-proof");

export function mintVerifiedProof(proof) {
  Object.defineProperty(proof, VERIFIED_PROOF, { value: true, enumerable: false });
  return proof;
}

export function isApiVerifiedProof(proof) {
  return !!proof && proof[VERIFIED_PROOF] === true;
}
