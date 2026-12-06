import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MediaController } from './media.controller';
import { ChatActivityService } from './chat-activity.service';
import { AuthService } from '../auth/auth.service';

describe('MediaController', () => {
  let controller: MediaController;

  const mockChatActivityService = {
    getMediaFilePath: jest.fn(),
  };

  const mockJwtService = {
    verifyAsync: jest.fn(),
  };

  const mockAuthService = {
    isSessionActive: jest.fn().mockResolvedValue(true),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAuthService.isSessionActive.mockResolvedValue(true);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [
        { provide: ChatActivityService, useValue: mockChatActivityService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: AuthService, useValue: mockAuthService },
      ],
    }).compile();

    controller = module.get<MediaController>(MediaController);
  });

  it('should stream media file when JWT and session are valid', async () => {
    const decodedUser = { id: 'admin-1', user_type: 'admin', session_id: 'sess-1' };
    mockJwtService.verifyAsync.mockResolvedValueOnce(decodedUser);
    mockChatActivityService.getMediaFilePath.mockResolvedValueOnce({
      filePath: '/tmp/media/act-1/img.jpg',
      mimeType: 'image/jpeg',
    });

    const mockRes = {
      setHeader: jest.fn(),
      sendFile: jest.fn(),
    } as any;

    await controller.getMediaFile('act-1', 'img.jpg', 'valid-jwt', '', mockRes);

    expect(mockJwtService.verifyAsync).toHaveBeenCalledWith('valid-jwt');
    expect(mockAuthService.isSessionActive).toHaveBeenCalledWith('admin-1', 'sess-1');
    expect(mockChatActivityService.getMediaFilePath).toHaveBeenCalledWith(
      'act-1',
      'img.jpg',
      decodedUser,
    );
    expect(mockRes.setHeader).toHaveBeenCalledWith('Content-Type', 'image/jpeg');
    expect(mockRes.setHeader).toHaveBeenCalledWith('Content-Disposition', 'inline');
    expect(mockRes.sendFile).toHaveBeenCalledWith('/tmp/media/act-1/img.jpg');
  });

  it('should reject media request when session is superseded', async () => {
    mockJwtService.verifyAsync.mockResolvedValueOnce({
      id: 'agent-1',
      session_id: 'old-sess',
    });
    mockAuthService.isSessionActive.mockResolvedValueOnce(false);

    const mockRes = { setHeader: jest.fn(), sendFile: jest.fn() } as any;

    await expect(
      controller.getMediaFile('act-1', 'img.jpg', '', 'Bearer stale-jwt', mockRes),
    ).rejects.toThrow(UnauthorizedException);
    expect(mockRes.sendFile).not.toHaveBeenCalled();
  });
});
