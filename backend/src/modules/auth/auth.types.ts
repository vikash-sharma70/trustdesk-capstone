import type { UserRole } from '@prisma/client';

export type { UserRole };

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

/** Claims carried inside our access tokens (in addition to iss/aud/iat/exp). */
export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
}

/** Actor string recorded on audit trails, e.g. `user:<uuid>` or `system:seed`. */
export function actorOf(user: AuthUser): string {
  return `user:${user.id}`;
}
