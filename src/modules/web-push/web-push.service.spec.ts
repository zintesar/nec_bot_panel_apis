import { Test, TestingModule } from '@nestjs/testing';
import { WebPushService } from './web-push.service';
import { PUSH_SUBSCRIPTION_REPOSITORY } from '../../config/constants';
import * as webpush from 'web-push';

jest.mock('web-push', () => ({
  setVapidDetails: jest.fn(),
  sendNotification: jest.fn(),
}));

describe('WebPushService', () => {
  let service: WebPushService;

  const mockPushSubRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    findAll: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebPushService,
        {
          provide: PUSH_SUBSCRIPTION_REPOSITORY,
          useValue: mockPushSubRepo,
        },
      ],
    }).compile();

    service = module.get<WebPushService>(WebPushService);
  });

  describe('onModuleInit & getVapidPublicKey', () => {
    it('should initialize VAPID details on module init', () => {
      service.onModuleInit();
      expect(webpush.setVapidDetails).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.any(String),
      );
    });

    it('should return VAPID public key', () => {
      const result = service.getVapidPublicKey();
      expect(result).toHaveProperty('publicKey');
      expect(typeof result.publicKey).toBe('string');
      expect(result.publicKey.length).toBeGreaterThan(10);
    });
  });

  describe('subscribe', () => {
    const dto = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-1',
      keys: {
        p256dh: 'p256dh-key-test',
        auth: 'auth-key-test',
      },
      userAgent: 'Chrome Test',
    };

    it('should create new subscription if not exists', async () => {
      mockPushSubRepo.findOne.mockResolvedValueOnce(null);
      mockPushSubRepo.create.mockResolvedValueOnce({
        Id: 'sub-1',
        ...dto,
      });

      const result = await service.subscribe('agent-uuid-1', dto);

      expect(mockPushSubRepo.findOne).toHaveBeenCalledWith({
        where: { Endpoint: dto.endpoint },
      });
      expect(mockPushSubRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          User_Id: 'agent-uuid-1',
          Endpoint: dto.endpoint,
          P256dh: dto.keys.p256dh,
          Auth: dto.keys.auth,
          User_Agent: dto.userAgent,
          Is_Active: true,
        }),
      );
      expect(result.success).toBe(true);
    });

    it('should update existing subscription if endpoint exists', async () => {
      const mockExisting = {
        Id: 'sub-1',
        User_Id: 'old-user-id',
        Endpoint: dto.endpoint,
        update: jest.fn().mockResolvedValue(true),
      };
      mockPushSubRepo.findOne.mockResolvedValueOnce(mockExisting);

      const result = await service.subscribe('agent-uuid-2', dto);

      expect(mockExisting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          User_Id: 'agent-uuid-2',
          P256dh: dto.keys.p256dh,
          Auth: dto.keys.auth,
          Is_Active: true,
        }),
      );
      expect(result.success).toBe(true);
    });
  });

  describe('unsubscribe', () => {
    it('should deactivate subscription if exists', async () => {
      const mockExisting = {
        Id: 'sub-1',
        Endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-1',
        update: jest.fn().mockResolvedValue(true),
      };
      mockPushSubRepo.findOne.mockResolvedValueOnce(mockExisting);

      const result = await service.unsubscribe({
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub-1',
      });

      expect(mockExisting.update).toHaveBeenCalledWith(
        expect.objectContaining({
          Is_Active: false,
        }),
      );
      expect(result.success).toBe(true);
    });

    it('should succeed gracefully if subscription not found', async () => {
      mockPushSubRepo.findOne.mockResolvedValueOnce(null);

      const result = await service.unsubscribe({
        endpoint: 'https://fcm.googleapis.com/fcm/send/not-found',
      });

      expect(result.success).toBe(true);
    });
  });

  describe('sendPushNotificationToAgents', () => {
    const payload = {
      title: '🚨 Human Support Requested',
      body: 'Need help with order #1234',
      data: { activityId: 'act-1' },
    };

    it('should send push notification to targeted agents', async () => {
      const mockSubs = [
        {
          Id: 'sub-1',
          Endpoint: 'https://fcm.googleapis.com/fcm/send/1',
          P256dh: 'p1',
          Auth: 'a1',
          update: jest.fn(),
        },
        {
          Id: 'sub-2',
          Endpoint: 'https://fcm.googleapis.com/fcm/send/2',
          P256dh: 'p2',
          Auth: 'a2',
          update: jest.fn(),
        },
      ];
      mockPushSubRepo.findAll.mockResolvedValueOnce(mockSubs);
      (webpush.sendNotification as jest.Mock).mockResolvedValue({});

      const result = await service.sendPushNotificationToAgents(['agent-1', 'agent-2'], payload);

      expect(result.sent).toBe(2);
      expect(result.failed).toBe(0);
      expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
    });

    it('should deactivate expired subscription when webpush throws 410 Gone', async () => {
      const mockSubExpired = {
        Id: 'sub-expired',
        Endpoint: 'https://fcm.googleapis.com/fcm/send/expired',
        P256dh: 'p1',
        Auth: 'a1',
        update: jest.fn().mockResolvedValue(true),
      };
      mockPushSubRepo.findAll.mockResolvedValueOnce([mockSubExpired]);
      (webpush.sendNotification as jest.Mock).mockRejectedValueOnce({
        statusCode: 410,
        message: 'Subscription has expired or is no longer valid',
      });

      const result = await service.sendPushNotificationToAgents(null, payload);

      expect(result.sent).toBe(0);
      expect(result.failed).toBe(1);
      expect(mockSubExpired.update).toHaveBeenCalledWith(
        expect.objectContaining({ Is_Active: false }),
      );
    });

    it('should return 0/0 when no active subscriptions exist', async () => {
      mockPushSubRepo.findAll.mockResolvedValueOnce([]);

      const result = await service.sendPushNotificationToAgents(['agent-1'], payload);

      expect(result.sent).toBe(0);
      expect(result.failed).toBe(0);
      expect(webpush.sendNotification).not.toHaveBeenCalled();
    });
  });
});
