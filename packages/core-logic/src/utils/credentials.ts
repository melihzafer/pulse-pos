import { compare, hash } from 'bcrypt-ts';

/** bcrypt hashes for passwords and PINs. bcrypt-ts is pure JS, so it runs in every client. */
const BCRYPT_ROUNDS = 10;

export type SecretKind = 'password' | 'pin';

export interface VerifyResult {
  valid: boolean;
  /** True when the stored value uses an old format and should be replaced. */
  needsRehash: boolean;
}

export const hashSecret = (secret: string): Promise<string> => hash(secret, BCRYPT_ROUNDS);

export async function verifySecret(
  secret: string,
  stored: string | undefined,
  kind: SecretKind,
): Promise<VerifyResult> {
  if (!stored) return { valid: false, needsRehash: false };
  if (stored.startsWith('$2')) return { valid: await compare(secret, stored), needsRehash: false };

  // Values written before bcrypt: a 32-bit hash for users, plain digits for cashiers.
  // Accepted once, then replaced by the caller.
  const legacy = stored.startsWith('pin_') || stored.startsWith('pwd_');
  const candidate = legacy ? legacyHash(secret, kind) : kind === 'pin' ? secret : undefined;
  const valid = candidate === stored;
  return { valid, needsRehash: valid };
}

/** The pre-bcrypt hash. Kept only to migrate existing accounts on their next login. */
function legacyHash(secret: string, kind: SecretKind): string {
  let value = 0;
  for (let i = 0; i < secret.length; i++) {
    value = ((value << 5) - value + secret.charCodeAt(i)) | 0;
  }
  return `${kind === 'pin' ? 'pin_' : 'pwd_'}${Math.abs(value).toString(16)}`;
}
