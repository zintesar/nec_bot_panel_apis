import {
  Controller,
  Body,
  Post,
  UseGuards,
  Request,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { JwtAuthGuard, JwtRefreshAuthGuard } from './guards';
import { JwtAdminAuthGuard } from '../../middleware/guards';
import {
  LoginAuthDto,
  RefreshAuthDto,
  RegisterAuthDto,
  ForgotPasswordDto,
  VerifyOtpResetPasswordDto,
  AuthChangePasswordDto,
  AdminChangeAgentPasswordDto,
} from '../../dto';
import { UNAUTHORIZED } from '../../helpers/responseHelper';
import {
  ApiLoginDoc,
  ApiRefreshTokenDoc,
  ApiLogoutDoc,
  ApiRegisterDoc,
  ApiForgotPasswordDoc,
  ApiVerifyOtpResetPasswordDoc,
  ApiChangePasswordDoc,
  ApiAdminChangeAgentPasswordDoc,
} from './auth.swagger';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) { }

  /**
   * POST /auth/v1/login
   * Validates credentials and issues a fresh access + refresh token pair.
   */
  @ApiLoginDoc()
  @Post('v1/login')
  async login(@Request() req, @Body() login: LoginAuthDto) {
    const user = await this.authService.validateUser(
      login.username,
      login.password,
    );
    if (!user) {
      throw new UnauthorizedException(
        UNAUTHORIZED(req.i18n.__('invalidusercredentials'), req),
      );
    }
    return this.authService.login(user);
  }

  /**
   * POST /auth/v1/refresh-token
   * Protected by the refresh-token strategy.
   * Re-issues a new token pair using the validated refresh token.
   */
  @ApiRefreshTokenDoc()
  @UseGuards(JwtRefreshAuthGuard)
  @Post('v1/refresh-token')
  async refreshToken(@Request() req, @Body() _body: RefreshAuthDto) {
    // req.user is populated by RefreshTokenStrategy.validate()
    return this.authService.login(req.user);
  }

  /**
   * POST /auth/v1/logout
   * Protected by the access-token strategy.
   * Logs out the authenticated user.
   */
  @ApiLogoutDoc()
  @UseGuards(JwtAuthGuard)
  @Post('v1/logout')
  async logout(@Request() req) {
    await this.authService.logout(req.user.id);
    return { message: 'Logged out successfully' };
  }

  /**
   * POST /auth/v1/register
   * Registers a new user.
   */
  @ApiRegisterDoc()
  @Post('v1/register')
  async register(@Request() req, @Body() register: RegisterAuthDto) {
    return this.authService.register(register);
  }

  /**
   * POST /auth/v1/forgot-password
   * Generates a 6-digit OTP verification code and emails it to the user.
   */
  @ApiForgotPasswordDoc()
  @Post('v1/forgot-password')
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.requestPasswordResetOtp(dto);
  }

  /**
   * POST /auth/v1/verify-otp
   * Validates the 6-digit OTP, generates a temporary password,
   * updates the user account, and emails the temporary password to the user.
   */
  @ApiVerifyOtpResetPasswordDoc()
  @Post('v1/verify-otp')
  async verifyOtpAndResetPassword(@Body() dto: VerifyOtpResetPasswordDto) {
    return this.authService.verifyOtpAndGenerateTemporaryPassword(dto);
  }

  /**
   * POST /auth/v1/change-password
   * Changes the authenticated user's password after verifying old_password
   * and matching new_password with confirm_new_password.
   */
  @ApiChangePasswordDoc()
  @UseGuards(JwtAuthGuard)
  @Post('v1/change-password')
  async changePassword(@Request() req, @Body() dto: AuthChangePasswordDto) {
    const userId = req.user?.id || req.user?.Id || req.user?.user_id;
    return this.authService.changePassword(userId, dto);
  }

  /**
   * POST /auth/v1/admin/change-password
   * Admin-only endpoint to change an agent's password by agent_id.
   */
  @ApiAdminChangeAgentPasswordDoc()
  @UseGuards(JwtAdminAuthGuard)
  @Post('v1/admin/change-password')
  async adminChangeAgentPassword(
    @Request() req,
    @Body() dto: AdminChangeAgentPasswordDto,
  ) {
    return this.authService.adminChangeAgentPassword(dto, req.user);
  }
}
