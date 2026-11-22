import { Test, TestingModule } from '@nestjs/testing';
import { WebPushController } from './web-push.controller';
import { WebPushService } from './web-push.service';

describe('WebPushController', () => {
  let controller: WebPushController;
  let service: WebPushService;

  const mockWebPushService = {
    getVapidPublicKey: jest.fn().mockReturnValue({
      publicKey: 'BKVRhu8feH9soLovTnWPcfKshBv9dXIHYCui6uqqyTl4DWd97bPDwuPKpkcxIKY3IoOU3mOQOq2j_PzW_WsLeUs',
    }),
    subscribe: jest.fn().mockResolvedValue({
      success: true,
      message: 'Push notification subscription saved successfully',
    }),
    unsubscribe: jest.fn().mockResolvedValue({
      success: true,
      message: 'Push notification subscription removed successfully',
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WebPushController],
      providers: [
        {
          provide: WebPushService,
          useValue: mockWebPushService,
        },
      ],
    }).compile();

    controller = module.get<WebPushController>(WebPushController);
    service = module.get<WebPushService>(WebPushService);
  });

  describe('getVapidPublicKey', () => {
    it('should return VAPID public key', () => {
      const result = controller.getVapidPublicKey();
      expect(result).toHaveProperty('publicKey');
      expect(service.getVapidPublicKey).toHaveBeenCalled();
    });
  });

  describe('subscribe', () => {
    it('should extract userId from req.user and call service.subscribe', async () => {
      const req = {
        user: { id: 'agent-uuid-123', email: 'agent@nec.com' },
      };
      const dto = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub',
        keys: {
          p256dh: 'p256dh-key',
          auth: 'auth-key',
        },
        userAgent: 'Chrome',
      };

      const result = await controller.subscribe(req, dto);

      expect(service.subscribe).toHaveBeenCalledWith('agent-uuid-123', dto);
      expect(result.success).toBe(true);
    });
  });

  describe('unsubscribe', () => {
    it('should call service.unsubscribe with dto', async () => {
      const dto = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub',
      };

      const result = await controller.unsubscribe(dto);

      expect(service.unsubscribe).toHaveBeenCalledWith(dto);
      expect(result.success).toBe(true);
    });
  });
});
