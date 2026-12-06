import bcrypt from 'bcryptjs';

const BCRYPT_COST = 12;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * Pre-computed hash used when a login targets an unknown email, so both paths spend the
 * same bcrypt time and response timing does not reveal which accounts exist.
 */
export const TIMING_EQUALISER_HASH = bcrypt.hashSync('trustdesk-timing-equaliser', BCRYPT_COST);
