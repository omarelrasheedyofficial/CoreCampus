// Synthetic JWT minting for negative tests. Keys are generated in memory per run; nothing here is a real credential.
import { SignJWT, generateKeyPair, exportJWK } from 'jose';

export async function makeSyntheticIdp() {
  const trusted = await generateKeyPair('ES256', { extractable: true });
  const other = await generateKeyPair('ES256', { extractable: true });
  const pub = await exportJWK(trusted.publicKey);
  Object.assign(pub, { kid: 'synthetic-test-key', alg: 'ES256', use: 'sig' });
  return { trustedPrivate: trusted.privateKey, otherPrivate: other.privateKey, jwks: [pub] };
}

/** Claims shaped like a Supabase access token for a synthetic user. exp/nbf offsets are seconds relative to now. */
export async function mint({ key, kid = 'synthetic-test-key', sub, sessionId, email, issuer, expOffset = 3600, iatOffset = 0, alg = 'ES256', omit = [] }) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { email, role: 'authenticated', aal: 'aal1', amr: [{ method: 'password', timestamp: now }], session_id: sessionId, app_metadata: {}, user_metadata: {} };
  for (const o of omit) delete claims[o];
  const jwt = new SignJWT(claims).setProtectedHeader({ alg, kid, typ: 'JWT' }).setIssuer(issuer).setAudience('authenticated').setSubject(sub)
    .setIssuedAt(now + iatOffset).setExpirationTime(now + expOffset);
  return jwt.sign(key);
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Unsigned token with alg "none". */
export function unsignedToken(payload) {
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.`;
}

/** Replace the payload of a signed token, keeping header and ORIGINAL signature (tampering). */
export function tamperPayload(token, patch) {
  const [h, p, s] = token.split('.');
  const payload = { ...JSON.parse(Buffer.from(p, 'base64url')), ...patch };
  return `${h}.${b64(payload)}.${s}`;
}
