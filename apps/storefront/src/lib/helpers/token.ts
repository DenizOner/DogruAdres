// #179 (IR-21): isTokenExpired is a UX-ONLY hint for client-side redirect decisions
// in Next.js middleware. It decodes the JWT payload WITHOUT verifying the signature
// because Edge Runtime cannot perform cryptographic JWT verification at acceptable cost.
//
// SECURITY CONTRACT: This function MUST NOT be used as an authorization gate.
// Real authorization is enforced server-side: Medusa backend validates every request
// with a fully verified JWT (signature + expiry + claims) before granting access to
// any protected resource. Middleware redirect shortcuts a round-trip for expired tokens,
// but cannot bypass the backend authorization layer.
//
// Source evidence: packages/api/src/api/middlewares.ts imports `authenticate` from
// `@medusajs/medusa` — the official Medusa SDK JWT authentication middleware —
// which performs full cryptographic signature + claims verification on every request.

const decodeJwt = (token: string) => {
  try {
    const payload = token.split('.')[1];
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
    return decoded;
  } catch {
    return null;
  }
};

/**
 * UX-only hint: returns true if the JWT `exp` claim indicates the token has expired.
 * Does NOT verify the JWT signature — use only for client-side redirect decisions.
 * All real authorization must be enforced by the authenticated backend.
 */
export const isTokenExpired = (token: string | null) => {
  if (!token) return true;

  const payload = decodeJwt(token);
  if (!payload?.exp) return true;

  return payload.exp * 1000 < Date.now();
};
