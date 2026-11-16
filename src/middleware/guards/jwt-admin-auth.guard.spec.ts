import { JwtAdminAuthGuard } from './JwtAuthGuard';
import { UnauthorizedException } from '@nestjs/common';

describe('JwtAdminAuthGuard', () => {
  let guard: JwtAdminAuthGuard;

  beforeEach(() => {
    guard = new JwtAdminAuthGuard();
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('should allow user if user_type is admin', () => {
    const mockUser = { id: 'u1', user_type: 'admin' };
    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => ({ i18n: { __: (k: string) => k } }),
      }),
    };
    (guard as any).context = mockContext;
    const result = guard.handleRequest(null, mockUser, null, null, null);
    expect(result).toBe(mockUser);
  });

  it('should allow user if User_Type is ADMIN (case insensitive)', () => {
    const mockUser = { id: 'u1', User_Type: 'ADMIN' };
    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => ({ i18n: { __: (k: string) => k } }),
      }),
    };
    (guard as any).context = mockContext;
    const result = guard.handleRequest(null, mockUser, null, null, null);
    expect(result).toBe(mockUser);
  });

  it('should throw UnauthorizedException if user_type is not admin', () => {
    const mockUser = { id: 'u1', user_type: 'agent' };
    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => ({ i18n: { __: (k: string) => k } }),
      }),
    };
    (guard as any).context = mockContext;
    expect(() => guard.handleRequest(null, mockUser, null, null, null)).toThrow(
      UnauthorizedException,
    );
  });

  it('should throw UnauthorizedException if user is missing', () => {
    const mockContext = {
      switchToHttp: () => ({
        getRequest: () => ({ i18n: { __: (k: string) => k } }),
      }),
    };
    (guard as any).context = mockContext;
    expect(() => guard.handleRequest(null, null, null, null, null)).toThrow(
      UnauthorizedException,
    );
  });
});

