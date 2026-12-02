import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { USER_REPOSITORY } from '@config/constants';
import { UserModel } from '@models/index';
import { AuthService } from './auth.service';

@Injectable()
export class RefreshTokenStrategy extends PassportStrategy(
  Strategy,
  'jwt-refresh',
) {
  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepository: typeof UserModel,
    @Optional() private readonly authService?: AuthService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromBodyField('refresh_token'),
      ignoreExpiration: false,
      secretOrKey: process.env.REFRESH_KEY,
    });
  }

  async validate(payload: any) {
    const userId = payload.user_id || payload.id;
    const user = await (this.userRepository as any).findByPk(userId);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const currentVersion = user.Token_Version ?? 1;
    const tokenVersion = payload.token_version ?? 1;

    if (currentVersion !== tokenVersion) {
      throw new UnauthorizedException('Session expired or revoked');
    }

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

    const plainUser = user.get({ plain: true });
    const { password: _pw, Password: _pw2, ...result } = plainUser;
    return {
      ...result,
      id: userId,
      user_id: userId,
    };
  }
}

