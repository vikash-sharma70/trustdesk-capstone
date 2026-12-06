import type { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { UnauthenticatedError } from '../../lib/errors.js';
import type { LoginInput } from './auth.schemas.js';
import type { AccessTokenClaims, AuthUser } from './auth.types.js';
import { TIMING_EQUALISER_HASH, verifyPassword } from './password.js';

export interface AuthConfig {
  jwtSecret: string;
  jwtExpiresIn: string;
  jwtIssuer: string;
  jwtAudience: string;
}

export interface LoginResult {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  user: AuthUser;
}

const INVALID_CREDENTIALS = 'Invalid email or password';
const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };

/** Convert `15m` / `8h` / `1d` into seconds. Format is validated by the env schema. */
export function durationToSeconds(duration: string): number {
  const match = /^(\d+)([smhd])$/.exec(duration);
  if (!match) throw new Error(`Invalid duration: ${duration}`);
  return Number(match[1]) * (UNIT_SECONDS[match[2] as string] as number);
}

export class AuthService {
  private readonly expiresInSeconds: number;

  constructor(
    private readonly db: PrismaClient,
    private readonly config: AuthConfig,
  ) {
    this.expiresInSeconds = durationToSeconds(config.jwtExpiresIn);
  }

  async login({ email, password }: LoginInput): Promise<LoginResult> {
    const user = await this.db.user.findUnique({ where: { email } });

    // Always run bcrypt so timing does not leak whether the account exists.
    const passwordOk = await verifyPassword(password, user?.passwordHash ?? TIMING_EQUALISER_HASH);
    if (!user || !passwordOk || !user.isActive) {
      throw new UnauthenticatedError(INVALID_CREDENTIALS);
    }

    await this.db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    const claims: AccessTokenClaims = { sub: user.id, role: user.role };
    const accessToken = jwt.sign(claims, this.config.jwtSecret, {
      algorithm: 'HS256',
      expiresIn: this.expiresInSeconds,
      issuer: this.config.jwtIssuer,
      audience: this.config.jwtAudience,
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: this.expiresInSeconds,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    };
  }

  /** Verify a bearer token and return the (still active) user it belongs to. */
  async resolveAccessToken(token: string): Promise<AuthUser> {
    let subject: string;
    try {
      const decoded = jwt.verify(token, this.config.jwtSecret, {
        algorithms: ['HS256'],
        issuer: this.config.jwtIssuer,
        audience: this.config.jwtAudience,
      });
      if (typeof decoded === 'string' || typeof decoded.sub !== 'string') {
        throw new Error('unexpected token payload');
      }
      subject = decoded.sub;
    } catch {
      throw new UnauthenticatedError('Invalid or expired access token');
    }

    const user = await this.db.user.findUnique({
      where: { id: subject },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthenticatedError('Invalid or expired access token');
    }
    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }
}
