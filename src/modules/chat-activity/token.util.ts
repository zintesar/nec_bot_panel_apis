import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from '../auth/auth.service';

/**
 * Verifies a JWT from either the Authorization Bearer header or ?token= query param,
 * and enforces single-session active check when AuthService is available.
 */
export async function verifyBearerOrQueryToken(
  jwtService?: JwtService,
  authService?: AuthService,
  authHeader?: string,
  queryToken?: string,
): Promise<any> {
  const bearerToken = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const token = bearerToken || queryToken?.trim();

  if (!token || !jwtService) {
    throw new UnauthorizedException('Authentication token is required');
  }

  let user: any;
  try {
    user = await jwtService.verifyAsync(token);
  } catch {
    throw new UnauthorizedException('Invalid or expired token');
  }

  if (authService) {
    const active = await authService.isSessionActive(
      user.user_id || user.id,
      user.session_id,
    );
    if (!active) {
      throw new UnauthorizedException(
        'Session expired or logged in from another device',
      );
    }
  }

  return user;
}
