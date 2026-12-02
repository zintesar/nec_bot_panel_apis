import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(@Optional() private readonly authService?: AuthService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWTKEY,
    });
  }

  async validate(payload: any) {
    const userId = payload.user_id || payload.id;
    if (this.authService) {
      const active = await this.authService.isSessionActive(
        userId,
        payload.session_id,
      );
      if (!active) {
        throw new UnauthorizedException(
          'Session expired or logged in from another device',
        );
      }
    }

    return {
      id: userId,
      user_id: userId,
      name: payload.name || payload.Name,
      email: payload.email || payload.Email,
      user_type: payload.user_type || payload.User_Type,
      ...payload,
    };
  }
}

