import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: {
            validateUser: jest.fn(),
            login: jest.fn(),
            logout: jest.fn(),
            register: jest.fn(),
            requestPasswordResetOtp: jest.fn(),
            verifyOtpAndGenerateTemporaryPassword: jest.fn(),
            changePassword: jest.fn(),
            adminChangeAgentPassword: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should delegate forgotPassword to AuthService.requestPasswordResetOtp', async () => {
    const authService = controller['authService'];
    const mockRes = { success: true, message: 'OTP sent' };
    (authService.requestPasswordResetOtp as jest.Mock).mockResolvedValue(mockRes);

    const dto = { email: 'user@example.com' };
    const result = await controller.forgotPassword(dto);

    expect(result).toBe(mockRes);
    expect(authService.requestPasswordResetOtp).toHaveBeenCalledWith(dto);
  });

  it('should delegate verifyOtpAndResetPassword to AuthService.verifyOtpAndGenerateTemporaryPassword', async () => {
    const authService = controller['authService'];
    const mockRes = { success: true, message: 'Temporary password sent' };
    (authService.verifyOtpAndGenerateTemporaryPassword as jest.Mock).mockResolvedValue(mockRes);

    const dto = { email: 'user@example.com', otp: '123456' };
    const result = await controller.verifyOtpAndResetPassword(dto);

    expect(result).toBe(mockRes);
    expect(authService.verifyOtpAndGenerateTemporaryPassword).toHaveBeenCalledWith(dto);
  });

  it('should delegate changePassword to AuthService.changePassword', async () => {
    const authService = controller['authService'];
    const mockRes = { success: true, message: 'Password changed successfully' };
    (authService.changePassword as jest.Mock).mockResolvedValue(mockRes);

    const req = { user: { id: 'user-uuid-1' } };
    const dto = {
      old_password: 'OldPassword1!',
      new_password: 'NewPassword2!',
      confirm_new_password: 'NewPassword2!',
    };
    const result = await controller.changePassword(req, dto);

    expect(result).toBe(mockRes);
    expect(authService.changePassword).toHaveBeenCalledWith('user-uuid-1', dto);
  });

  it('should delegate adminChangeAgentPassword to AuthService.adminChangeAgentPassword', async () => {
    const authService = controller['authService'];
    const mockRes = { success: true, message: 'Agent password changed successfully' };
    (authService.adminChangeAgentPassword as jest.Mock).mockResolvedValue(mockRes);

    const req = { user: { id: 'admin-uuid-1', user_type: 'admin' } };
    const dto = {
      agent_id: 'agent-uuid-1',
      password: 'NewAgentPassword1!',
    };
    const result = await controller.adminChangeAgentPassword(req, dto);

    expect(result).toBe(mockRes);
    expect(authService.adminChangeAgentPassword).toHaveBeenCalledWith(dto, req.user);
  });
});
