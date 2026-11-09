import type { AuthenticatedUser } from '@clinic/contracts';

export interface AccessTokenClaims {
  jti: string;
  sub: string;
  sid: string;
  typ: 'access';
}

export interface AuthResult {
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: AuthenticatedUser;
}

export interface AuthenticatedAccess {
  sessionId: string;
  user: AuthenticatedUser;
}
