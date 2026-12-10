import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ChatActivityService } from './chat-activity.service';
import { ChatBotService } from './chat-bot.service';
import { EmailSendService } from '../email-send/email-send.service';
import { WebPushService } from '../web-push/web-push.service';
import { ChatStreamService } from '../chat-stream/chat-stream.service';
import { ChatSessionService } from '../chat-session/chat-session.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { CHAT_ACTIVITY_REPOSITORY, CHAT_REPOSITORY, CUSTOMER_REPOSITORY, USER_REPOSITORY } from '@config/constants';
import axios from 'axios';

jest.mock('axios');
jest.mock('@config/winstonLog', () => ({
  winstonLog: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('ChatActivityService - sendWhatsAppTextMessage', () => {
  let service: ChatActivityService;

  const mockUserRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    findAll: jest.fn(),
  };

  const mockChatActivityRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    findAll: jest.fn(),
    count: jest.fn(),
    increment: jest.fn(),
  };

  const mockChatRepo = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
  };

  const mockCustomerRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
  };

  const mockChatBotService = {
    callBotApi: jest.fn(),
  };

  const mockEmailSendService = {
    sendAgentHandoffAlert: jest.fn(),
  };

  const mockWebPushService = {
    sendPushNotificationToAgents: jest.fn().mockResolvedValue({ sent: 1, failed: 0 }),
    subscribe: jest.fn().mockResolvedValue({ success: true, message: 'Subscribed' }),
    unsubscribe: jest.fn().mockResolvedValue({ success: true, message: 'Unsubscribed' }),
    getVapidPublicKey: jest.fn().mockReturnValue({ publicKey: 'mock_key' }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    process.env.WHATSAPP_ACCESS_TOKEN = 'test_token';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatActivityService,
        ChatStreamService,
        ChatSessionService,
        WhatsAppService,
        {
          provide: USER_REPOSITORY,
          useValue: mockUserRepo,
        },
        {
          provide: CHAT_ACTIVITY_REPOSITORY,
          useValue: mockChatActivityRepo,
        },
        {
          provide: CHAT_REPOSITORY,
          useValue: mockChatRepo,
        },
        {
          provide: CUSTOMER_REPOSITORY,
          useValue: mockCustomerRepo,
        },
        {
          provide: ChatBotService,
          useValue: mockChatBotService,
        },
        {
          provide: EmailSendService,
          useValue: mockEmailSendService,
        },
        {
          provide: WebPushService,
          useValue: mockWebPushService,
        },
      ],
    }).compile();

    service = module.get<ChatActivityService>(ChatActivityService);
  });

  it('should throw BadRequestException if whatsapp_number is missing', async () => {
    await expect(
      service.sendWhatsAppTextMessage({
        whatsapp_number: '',
        text: 'hello',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should throw BadRequestException if text is missing', async () => {
    await expect(
      service.sendWhatsAppTextMessage({
        whatsapp_number: '16315551234',
        text: '',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should throw NotFoundException if user is not found in user table', async () => {
    mockChatActivityRepo.findOne.mockResolvedValueOnce({ Activity_Id: 'act-1' });
    mockUserRepo.findOne.mockResolvedValue(null);
    mockCustomerRepo.findOne.mockResolvedValue(null);

    await expect(
      service.sendWhatsAppTextMessage({
        whatsapp_number: '16315551234',
        text: 'hello',
        chat_activity_id: 'act-1',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should successfully send message when user exists and return result', async () => {
    const mockUser = {
      Id: '62352ff5-b6b4-4131-8f15-fce693cb2f33',
      Name: 'John Doe',
      Phone_Number: '16315551234',
      WhatsApp_Id: 16315551234,
    };

    mockUserRepo.findOne.mockResolvedValue(mockUser);
    mockChatActivityRepo.findOne.mockResolvedValue({
      Activity_Id: '2251d1da-b081-49c2-b17f-e4048442c93e',
      Customer_Id: '62352ff5-b6b4-4131-8f15-fce693cb2f33',
      Agent_Id: null,
    });
    mockChatRepo.create.mockResolvedValue({ Id: 'chat-uuid-1' });

    mockedAxios.post.mockResolvedValue({
      data: {
        messaging_product: 'whatsapp',
        contacts: [{ input: '16315551234', wa_id: '16315551234' }],
        messages: [{ id: 'wamid.HBgL...' }],
      },
    } as any);

    const result = await service.sendWhatsAppTextMessage({
      whatsapp_number: '16315551234',
      text: 'Order confirmed',
      chat_activity_id: '2251d1da-b081-49c2-b17f-e4048442c93e',
    });

    expect(result.success).toBe(true);
    expect(result.data.messageId).toBeDefined();
    expect(result.data.recipient.whatsAppId).toBe('16315551234');
    expect(mockChatRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        From: '123456789',
        To: '16315551234',
        Content: 'Order confirmed',
        Type: 'text',
      }),
    );
  });

  it('should successfully send message when customer exists in customerRepository', async () => {
    mockUserRepo.findOne.mockResolvedValue(null);
    const mockCustomer = {
      Id: 'cust-uuid-1',
      Name: 'Jane Customer',
      Phone_Number: '8801700000000',
      WhatsApp_Id: 8801700000000,
    };
    mockCustomerRepo.findOne.mockResolvedValue(mockCustomer);
    mockChatActivityRepo.findOne.mockResolvedValue({
      Activity_Id: 'act-uuid-1',
      Customer_Id: 'cust-uuid-1',
    });
    mockChatRepo.create.mockResolvedValue({ Id: 'chat-uuid-2' });

    mockedAxios.post.mockResolvedValue({
      data: {
        messaging_product: 'whatsapp',
        contacts: [{ input: '8801700000000', wa_id: '8801700000000' }],
        messages: [{ id: 'wamid.CUST...' }],
      },
    } as any);

    const result = await service.sendWhatsAppTextMessage({
      whatsapp_number: '8801700000000',
      text: 'Hello from customer lookup',
    });

    expect(result.success).toBe(true);
    expect(result.data.recipient.userId).toBe('cust-uuid-1');
  });

  describe('processWhatsAppTextMessage', () => {
    it('should take incoming text, call bot API, extract answer, and send to WhatsApp', async () => {
      const mockCustomer = {
        Id: 'cust-uuid-123',
        Name: 'Alice',
        Phone_Number: '8801812345678',
        WhatsApp_Id: 8801812345678,
      };
      mockCustomerRepo.findOne.mockResolvedValue(mockCustomer);
      mockChatActivityRepo.findOne.mockResolvedValue({
        Activity_Id: 'session-activity-999',
        Customer_Id: 'cust-uuid-123',
        Status: 0,
        save: jest.fn().mockResolvedValue(true),
      });
      mockChatRepo.create.mockImplementation((entry) => Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }));

      // Mock bot API reply
      const mockBotReply = {
        success: true,
        answer: 'Hello Alice, how can I help you today?',
        confidence: 95,
        session_id: 'session-activity-999',
      };
      mockChatBotService.callBotApi.mockResolvedValue(mockBotReply);

      const incomingMsg = {
        sender: '8801812345678',
        body: 'Hello',
        messageId: 'wamid.INCOMING123',
        timestamp: '1700000000',
        type: 'text',
        name: 'Alice',
      };

      const result = await service.processWhatsAppTextMessage(incomingMsg);

      // Verify incoming chat was saved
      expect(mockChatRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Activity_Id: 'session-activity-999',
          Content: 'Hello',
          Message_Id: 'wamid.INCOMING123',
        }),
      );

      // Verify bot API was called with text and session_id
      expect(mockChatBotService.callBotApi).toHaveBeenCalledWith({
        message: 'Hello',
        session_id: 'session-activity-999',
        language: 'en',
      });

      // Verify bot answer was saved to chat repository (STEP 7)
      expect(mockChatRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Activity_Id: 'session-activity-999',
          Content: 'Hello Alice, how can I help you today?',
          To: '8801812345678',
        }),
      );

      expect(result.botChat).toBeDefined();
      expect(result.botChat.Content).toBe('Hello Alice, how can I help you today?');
      expect(result.botResponse).toEqual({
        ...mockBotReply,
        total_cost_usd: null,
        total_tokens: null,
      });
    });

    it('should ignore message echoes and not trigger bot or outbound send', async () => {
      mockCustomerRepo.findOne.mockResolvedValue({ Id: 'cust-1' });
      mockChatActivityRepo.findOne.mockResolvedValue({ Activity_Id: 'act-1' });
      mockChatRepo.create.mockResolvedValue({ Id: 'echo-entry-1' });

      const sendSpy = jest.spyOn(service, 'sendWhatsAppTextMessage');

      const echoMsg = {
        sender: '8801812345678',
        body: 'Echo text from business',
        messageId: 'wamid.ECHO123',
        timestamp: '1700000000',
        type: 'text',
        isEcho: true,
      };

      const result = await service.processWhatsAppTextMessage(echoMsg);

      expect(mockChatBotService.callBotApi).not.toHaveBeenCalled();
      expect(sendSpy).not.toHaveBeenCalled();
      expect(result.incomingChat).toBeDefined();
    });

    it('should not dispatch WhatsApp message if bot returns no answer', async () => {
      mockCustomerRepo.findOne.mockResolvedValue({ Id: 'cust-1' });
      mockChatActivityRepo.findOne.mockResolvedValue({ Activity_Id: 'act-1', save: jest.fn() });
      mockChatRepo.create.mockResolvedValue({ Id: 'chat-1' });

      mockChatBotService.callBotApi.mockResolvedValue({
        success: false,
        answer: null,
      });

      const sendSpy = jest.spyOn(service, 'sendWhatsAppTextMessage');

      const incomingMsg = {
        sender: '8801812345678',
        body: 'Unknown query',
        messageId: 'wamid.IN123',
        timestamp: '1700000000',
        type: 'text',
      };

      await service.processWhatsAppTextMessage(incomingMsg);

      expect(mockChatBotService.callBotApi).toHaveBeenCalled();
      expect(sendSpy).not.toHaveBeenCalled();
    });
  });

  describe('getChatList', () => {
    it('should return paginated activities with only the last 1 chat for each activity', async () => {
      const mockActivities = [
        {
          Activity_Id: 'act-101',
          Customer_Id: 'cust-1',
          Status: 0,
          toJSON: () => ({ Activity_Id: 'act-101', Customer_Id: 'cust-1', Status: 0 }),
        },
        {
          Activity_Id: 'act-102',
          Customer_Id: 'cust-2',
          Status: 2,
          toJSON: () => ({ Activity_Id: 'act-102', Customer_Id: 'cust-2', Status: 2 }),
        },
      ];

      mockChatActivityRepo.findAll = jest.fn().mockResolvedValue(mockActivities);
      mockChatActivityRepo.count = jest.fn().mockResolvedValue(2);

      const mockChats = [
        { Id: 'chat-newest-1', Activity_Id: 'act-101', Content: 'Latest message for act 101', Timestamp: new Date('2026-11-11T12:00:00Z') },
        { Id: 'chat-older-1', Activity_Id: 'act-101', Content: 'Older message for act 101', Timestamp: new Date('2026-11-11T11:00:00Z') },
        { Id: 'chat-newest-2', Activity_Id: 'act-102', Content: 'Latest message for act 102', Timestamp: new Date('2026-11-11T12:30:00Z') },
      ];

      mockChatRepo.findAll = jest.fn().mockResolvedValue(mockChats);

      const result = await service.getChatList(1, 10, 'waiting');

      expect(result.success).toBe(true);
      expect(result.data.length).toBe(2);

      // Verify act-101 received only its latest message
      expect(result.data[0].last_chat.Id).toBe('chat-newest-1');

      // Verify act-102 received only its latest message
      expect(result.data[1].last_chat.Id).toBe('chat-newest-2');

      expect(result.pagination).toEqual({
        page: 1,
        limit: 10,
        total: 2,
      });
    });
  });

  describe('setPriority', () => {
    it('should successfully update priority for an existing chat activity', async () => {
      const mockActivity = {
        Activity_Id: 'act-uuid-1',
        Priority: 1,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockActivity);

      const result = await service.setPriority({
        activity_id: 'act-uuid-1',
        priority: 3,
      });

      expect(mockChatActivityRepo.findOne).toHaveBeenCalledWith({
        where: { Activity_Id: 'act-uuid-1' },
      });
      expect(mockActivity.Priority).toBe(3);
      expect(mockActivity.save).toHaveBeenCalled();
      expect(result.success).toBe(true);
      expect(result.data.Priority).toBe(3);
    });

    it('should throw NotFoundException if chat activity does not exist', async () => {
      mockChatActivityRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.setPriority({
          activity_id: 'non-existent',
          priority: 2,
        }),
      ).rejects.toThrow('Chat activity not found for UUID: non-existent');
    });

    it('should throw BadRequestException if activity UUID is missing', async () => {
      await expect(
        service.setPriority({
          activity_id: '',
          priority: 2,
        }),
      ).rejects.toThrow('Activity UUID is required');
    });

    it('should throw BadRequestException if priority is missing or not a number', async () => {
      await expect(
        service.setPriority({
          activity_id: 'act-1',
          priority: null as any,
        }),
      ).rejects.toThrow('Valid integer priority is required');
    });
  });

  describe('processWhatsAppTextMessage - human_support handoff', () => {
    const mockCustomer = {
      Id: 'cust-uuid-1',
      Name: 'Alice Smith',
      Phone_Number: '16315551234',
      WhatsApp_Id: 16315551234,
    };

    const mockMessage = {
      messageId: 'msg-wamid-123',
      from: '16315551234',
      sender: '16315551234',
      body: 'I want to speak with a real human agent please',
      type: 'text',
      timestamp: '1699999999',
    };

    it('should send WhatsApp reply, set status to 3, and email agents when human_support is true', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const mockChatActivity = {
        Activity_Id: 'act-uuid-100',
        Customer_Id: 'cust-uuid-1',
        Status: 2, // AI_ACTIVE
        Started_At: new Date(),
        Human_Takeover_At: null as any,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockChatActivity);
      mockChatRepo.create.mockResolvedValueOnce({ Id: 'chat-entry-1' });

      mockChatBotService.callBotApi.mockResolvedValueOnce({
        success: true,
        answer: 'Transferring you to a human agent.',
        human_support: true,
      });

      mockUserRepo.findAll.mockResolvedValueOnce([
        { Id: 'agent-1', Name: 'Support Agent 1', Email: 'agent1@nec.com' },
        { Id: 'agent-2', Name: 'Support Agent 2', Email: 'agent2@nec.com' },
      ]);

      const sendWhatsAppSpy = jest
        .spyOn(service, 'sendWhatsAppTextMessage')
        .mockResolvedValueOnce({ success: true, data: { messageId: 'wa-handoff-1' } } as any);

      const result = await service.processWhatsAppTextMessage(mockMessage as any);

      // Verify WhatsApp reply was also sent
      expect(sendWhatsAppSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          whatsapp_number: '16315551234',
          text: 'Transferring you to a human agent.',
          chat_activity_id: 'act-uuid-100',
        }),
        expect.any(Object),
      );
      expect(result.sentWhatsAppMessage).toEqual({ success: true, data: { messageId: 'wa-handoff-1' } });

      // Verify status updated to 3 (HUMAN_ACTIVE) and saved
      expect(mockChatActivity.Status).toBe(3);
      expect(mockChatActivity.Human_Takeover_At).toBeInstanceOf(Date);
      expect(mockChatActivity.save).toHaveBeenCalled();

      // Verify email alert dispatched to agents
      expect(mockEmailSendService.sendAgentHandoffAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          recipients: ['agent1@nec.com', 'agent2@nec.com'],
          activityId: 'act-uuid-100',
          customerMessage: mockMessage.body,
          customer: {
            name: 'Alice Smith',
            phone: '16315551234',
          },
        }),
      );

      // Verify push notification dispatched to agents
      expect(mockWebPushService.sendPushNotificationToAgents).toHaveBeenCalledWith(
        ['agent-1', 'agent-2'],
        expect.objectContaining({
          title: expect.stringContaining('Human Support Requested'),
          data: expect.objectContaining({
            activityId: 'act-uuid-100',
            customerPhone: '16315551234',
          }),
        }),
      );
    });

    it('should save bot answer in chat and NOT trigger email handoff when human_support is false', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const mockChatActivity = {
        Activity_Id: 'act-uuid-200',
        Customer_Id: 'cust-uuid-1',
        Status: 2,
        Started_At: new Date(),
        Human_Takeover_At: null as any,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockChatActivity);
      mockChatRepo.create.mockImplementation((entry) => Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }));

      mockChatBotService.callBotApi.mockResolvedValueOnce({
        success: true,
        answer: 'Hello! How can I help you today?',
        human_support: false,
      });

      const result = await service.processWhatsAppTextMessage(mockMessage as any);

      // Verify bot answer was recorded into chat repository
      expect(mockChatRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Activity_Id: 'act-uuid-200',
          Content: 'Hello! How can I help you today?',
          To: '16315551234',
        }),
      );
      expect(result.botChat).toBeDefined();
      expect(result.botChat.Content).toBe('Hello! How can I help you today?');

      // Verify status was NOT changed to 3 and email was NOT sent
      expect(mockChatActivity.Status).toBe(2);
      expect(mockEmailSendService.sendAgentHandoffAlert).not.toHaveBeenCalled();
    });

    it('should handle email failure gracefully without failing the entire message processing', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const mockChatActivity = {
        Activity_Id: 'act-uuid-300',
        Customer_Id: 'cust-uuid-1',
        Status: 2,
        Started_At: new Date(),
        Human_Takeover_At: null as any,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockChatActivity);
      mockChatRepo.create.mockResolvedValueOnce({ Id: 'chat-entry-3' });

      mockChatBotService.callBotApi.mockResolvedValueOnce({
        success: true,
        answer: 'Agent takeover',
        human_support: true,
      });

      mockUserRepo.findAll.mockResolvedValueOnce([
        { Id: 'agent-1', Name: 'Support Agent 1', Email: 'agent1@nec.com' },
      ]);

      mockEmailSendService.sendAgentHandoffAlert.mockRejectedValueOnce(
        new Error('SMTP connection error'),
      );

      jest
        .spyOn(service, 'sendWhatsAppTextMessage')
        .mockResolvedValueOnce({ success: true, data: { messageId: 'wa-handoff-2' } } as any);

      const result = await service.processWhatsAppTextMessage(mockMessage as any);

      // Processing should succeed despite email delivery error
      expect(mockChatActivity.Status).toBe(3);
      expect(mockChatActivity.save).toHaveBeenCalled();
      expect(result.sentWhatsAppMessage).toEqual({ success: true, data: { messageId: 'wa-handoff-2' } });
    });

    it('should retry WhatsApp send 3 times on failure and notify agents if all attempts fail', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const mockChatActivity = {
        Activity_Id: 'act-uuid-400',
        Customer_Id: 'cust-uuid-1',
        Status: 2,
        Started_At: new Date(),
        Human_Takeover_At: null as any,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockChatActivity);
      mockChatRepo.create.mockImplementation((entry) => Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }));

      mockChatBotService.callBotApi.mockResolvedValueOnce({
        success: true,
        answer: 'Here is your bot answer',
        human_support: false,
      });

      mockUserRepo.findAll.mockResolvedValueOnce([
        { Id: 'agent-1', Name: 'Support Agent 1', Email: 'agent1@nec.com' },
      ]);

      const sendWhatsAppSpy = jest
        .spyOn(service, 'sendWhatsAppTextMessage')
        .mockRejectedValue(new Error('Meta WhatsApp API gateway timeout'));

      const result = await service.processWhatsAppTextMessage(mockMessage as any);

      // Verify it retried exactly 3 times
      expect(sendWhatsAppSpy).toHaveBeenCalledTimes(3);

      // Verify status escalated to 3 (HUMAN_ACTIVE)
      expect(mockChatActivity.Status).toBe(3);
      expect(mockChatActivity.Human_Takeover_At).toBeInstanceOf(Date);
      expect(mockChatActivity.save).toHaveBeenCalled();

      // Verify email alert dispatched to agents requesting manual response
      expect(mockEmailSendService.sendAgentHandoffAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          recipients: ['agent1@nec.com'],
          activityId: 'act-uuid-400',
          customerMessage: expect.stringContaining('WhatsApp outbound message failed after 3 retry attempts'),
        }),
      );

      // Verify push notification dispatched to agents
      expect(mockWebPushService.sendPushNotificationToAgents).toHaveBeenCalledWith(
        ['agent-1'],
        expect.objectContaining({
          title: expect.stringContaining('Human Support Requested'),
          data: expect.objectContaining({
            activityId: 'act-uuid-400',
          }),
        }),
      );
    });

    it('should succeed if WhatsApp send retry succeeds on attempt 2 without escalating to agents', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const mockChatActivity = {
        Activity_Id: 'act-uuid-500',
        Customer_Id: 'cust-uuid-1',
        Status: 2,
        Started_At: new Date(),
        Human_Takeover_At: null as any,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockChatActivity);
      mockChatRepo.create.mockImplementation((entry) => Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }));

      mockChatBotService.callBotApi.mockResolvedValueOnce({
        success: true,
        answer: 'Here is your bot answer',
        human_support: false,
      });

      const sendWhatsAppSpy = jest
        .spyOn(service, 'sendWhatsAppTextMessage')
        .mockRejectedValueOnce(new Error('Temporary network glitch'))
        .mockResolvedValueOnce({
          success: true,
          data: { messageId: 'meta-msg-retry-success' },
        } as any);

      const result = await service.processWhatsAppTextMessage(mockMessage as any);

      // Verify it retried and succeeded on attempt 2
      expect(sendWhatsAppSpy).toHaveBeenCalledTimes(2);

      // Verify status was NOT escalated
      expect(mockChatActivity.Status).toBe(2);
      expect(mockEmailSendService.sendAgentHandoffAlert).not.toHaveBeenCalled();
      expect(result.sentWhatsAppMessage).toBeDefined();
    });

    it('should retry ChatBot API 3 times on failure and hand over to agents with notifications if all attempts fail', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const mockChatActivity = {
        Activity_Id: 'act-uuid-bot-fail',
        Customer_Id: 'cust-uuid-1',
        Status: 2,
        Started_At: new Date(),
        Human_Takeover_At: null as any,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockChatActivity);
      mockChatRepo.create.mockImplementation((entry) => Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }));

      mockChatBotService.callBotApi
        .mockRejectedValueOnce(new Error('Bot API timeout 1'))
        .mockResolvedValueOnce(new Error('Bot API 502 Bad Gateway'))
        .mockRejectedValueOnce(new Error('Bot API timeout 3'));

      mockUserRepo.findAll.mockResolvedValueOnce([
        { Id: 'agent-1', Name: 'Support Agent 1', Email: 'agent1@nec.com' },
      ]);

      const sendWhatsAppSpy = jest.spyOn(service, 'sendWhatsAppTextMessage');

      await service.processWhatsAppTextMessage(mockMessage as any);

      expect(mockChatBotService.callBotApi).toHaveBeenCalledTimes(3);
      expect(sendWhatsAppSpy).not.toHaveBeenCalled();

      expect(mockChatActivity.Status).toBe(3);
      expect(mockChatActivity.Human_Takeover_At).toBeInstanceOf(Date);
      expect(mockChatActivity.save).toHaveBeenCalled();

      expect(mockEmailSendService.sendAgentHandoffAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          recipients: ['agent1@nec.com'],
          activityId: 'act-uuid-bot-fail',
          customerMessage: expect.stringContaining('ChatBot API failed after 3 retry attempts'),
        }),
      );

      expect(mockWebPushService.sendPushNotificationToAgents).toHaveBeenCalledWith(
        ['agent-1'],
        expect.objectContaining({
          title: expect.stringContaining('Human Support Requested'),
          data: expect.objectContaining({
            activityId: 'act-uuid-bot-fail',
          }),
        }),
      );
    });

    it('should succeed if ChatBot API retry succeeds on attempt 2 without escalating to agents', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const mockChatActivity = {
        Activity_Id: 'act-uuid-bot-retry-ok',
        Customer_Id: 'cust-uuid-1',
        Status: 2,
        Started_At: new Date(),
        Human_Takeover_At: null as any,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockChatActivity);
      mockChatRepo.create.mockImplementation((entry) => Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }));

      mockChatBotService.callBotApi
        .mockRejectedValueOnce(new Error('Temporary bot glitch'))
        .mockResolvedValueOnce({
          success: true,
          answer: 'Recovered bot answer',
          human_support: false,
        });

      const sendWhatsAppSpy = jest
        .spyOn(service, 'sendWhatsAppTextMessage')
        .mockResolvedValueOnce({
          success: true,
          data: { messageId: 'meta-msg-bot-retry-ok' },
        } as any);

      const result = await service.processWhatsAppTextMessage(mockMessage as any);

      expect(mockChatBotService.callBotApi).toHaveBeenCalledTimes(2);
      expect(sendWhatsAppSpy).toHaveBeenCalledTimes(1);
      expect(mockChatActivity.Status).toBe(2);
      expect(mockEmailSendService.sendAgentHandoffAlert).not.toHaveBeenCalled();
      expect(result.sentWhatsAppMessage).toBeDefined();
    });
  });

  describe('Redis customer & session cache', () => {
    it('should skip customer and chatActivity DB lookups on Redis cache hit', async () => {
      const mockRedis = {
        get: jest.fn().mockResolvedValueOnce(
          JSON.stringify({
            customerId: 'cust-cached-1',
            customerName: 'Cached User',
            customerPhone: '+15550001111',
            customerWaId: 15550001111,
            activityId: 'act-cached-1',
            status: 2,
            agentId: null,
          }),
        ),
        setEx: jest.fn().mockResolvedValue('OK'),
        del: jest.fn().mockResolvedValue(1),
      };

      const activityRepoWithUpdate = { ...mockChatActivityRepo, update: jest.fn() } as any;
      const streamService = new ChatStreamService();
      const sessionService = new ChatSessionService(activityRepoWithUpdate, mockCustomerRepo as any, mockRedis);
      const whatsAppService = new WhatsAppService(
        activityRepoWithUpdate,
        mockChatRepo as any,
        mockUserRepo as any,
        mockCustomerRepo as any,
        mockEmailSendService as any,
        mockWebPushService as any,
        streamService,
        sessionService,
      );
      const cachedService = new ChatActivityService(
        activityRepoWithUpdate,
        mockChatRepo as any,
        mockUserRepo as any,
        mockCustomerRepo as any,
        mockChatBotService as any,
        mockWebPushService as any,
        streamService,
        sessionService,
        whatsAppService,
      );

      mockChatRepo.create.mockImplementation((entry) =>
        Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }),
      );
      mockChatBotService.callBotApi.mockResolvedValueOnce({
        success: true,
        answer: 'Cached session reply',
        human_support: false,
      });
      jest
        .spyOn(cachedService, 'sendWhatsAppTextMessage')
        .mockResolvedValueOnce({ success: true, data: { messageId: 'wa-1' } } as any);

      await cachedService.processWhatsAppTextMessage({
        sender: '+15550001111',
        body: 'hello',
        messageId: 'msg-cache-hit',
        timestamp: '1700000000',
        type: 'text',
      } as any);

      expect(mockRedis.get).toHaveBeenCalledWith('wa_session:15550001111');
      expect(mockCustomerRepo.findOne).not.toHaveBeenCalled();
      expect(mockChatActivityRepo.findOne).not.toHaveBeenCalled();
    });

    it('should populate Redis cache on miss and invalidate on human escalation', async () => {
      const mockRedis = {
        get: jest
          .fn()
          .mockResolvedValueOnce(null) // initial session lookup miss
          .mockResolvedValueOnce('wa_session:15550002222'), // index lookup during invalidation
        setEx: jest.fn().mockResolvedValue('OK'),
        del: jest.fn().mockResolvedValue(1),
      };

      const activityRepoWithUpdate = { ...mockChatActivityRepo, update: jest.fn() } as any;
      const streamService = new ChatStreamService();
      const sessionService = new ChatSessionService(activityRepoWithUpdate, mockCustomerRepo as any, mockRedis);
      const whatsAppService = new WhatsAppService(
        activityRepoWithUpdate,
        mockChatRepo as any,
        mockUserRepo as any,
        mockCustomerRepo as any,
        mockEmailSendService as any,
        mockWebPushService as any,
        streamService,
        sessionService,
      );
      const cachedService = new ChatActivityService(
        activityRepoWithUpdate,
        mockChatRepo as any,
        mockUserRepo as any,
        mockCustomerRepo as any,
        mockChatBotService as any,
        mockWebPushService as any,
        streamService,
        sessionService,
        whatsAppService,
      );

      mockCustomerRepo.findOne.mockResolvedValueOnce({
        Id: 'cust-miss-1',
        Name: 'Miss User',
        Phone_Number: '+15550002222',
        WhatsApp_Id: 15550002222,
      });
      const mockActivity = {
        Activity_Id: 'act-miss-1',
        Customer_Id: 'cust-miss-1',
        Agent_Id: null,
        Status: 2,
        save: jest.fn().mockResolvedValue(true),
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(mockActivity);
      mockChatRepo.create.mockImplementation((entry) =>
        Promise.resolve({ Id: entry.Id || 'chat-id', ...entry }),
      );
      mockChatBotService.callBotApi.mockResolvedValueOnce({
        success: true,
        answer: 'Connecting you to an agent',
        human_support: true,
      });
      mockUserRepo.findAll.mockResolvedValueOnce([]);

      await cachedService.processWhatsAppTextMessage({
        sender: '+15550002222',
        body: 'agent please',
        messageId: 'msg-cache-miss',
        timestamp: '1700000000',
        type: 'text',
      } as any);

      expect(mockRedis.setEx).toHaveBeenCalledWith(
        'wa_session:15550002222',
        3600,
        expect.any(String),
      );
      expect(mockRedis.setEx).toHaveBeenCalledWith(
        'wa_activity_key:act-miss-1',
        3600,
        'wa_session:15550002222',
      );
      expect(mockRedis.del).toHaveBeenCalledWith('wa_session:15550002222');
      expect(mockRedis.del).toHaveBeenCalledWith('wa_activity_key:act-miss-1');
    });
  });

  describe('processWhatsAppTextMessage - skip bot for HUMAN_ACTIVE and RESOLVED', () => {
    it.each([
      { label: 'HUMAN_ACTIVE (3)', status: 3, expectPush: true },
      { label: 'RESOLVED (1)', status: 1, expectPush: false },
    ])('should save incoming chat and skip callBotApi when status is $label', async ({ status, expectPush }) => {
      mockCustomerRepo.findOne.mockResolvedValueOnce({
        Id: 'cust-skip-1',
        Name: 'Skip User',
        Phone_Number: '16315559999',
        WhatsApp_Id: 16315559999,
      });
      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-skip-1',
        Customer_Id: 'cust-skip-1',
        Agent_Id: 'agent-1',
        Status: status,
      });
      mockChatRepo.create.mockResolvedValueOnce({ Id: 'chat-skip-1' });

      const result = await service.processWhatsAppTextMessage({
        sender: '16315559999',
        body: 'Hello again',
        messageId: `msg-skip-${status}`,
        timestamp: '1700000000',
        type: 'text',
      } as any);

      expect(mockChatRepo.create).toHaveBeenCalledTimes(1);
      expect(mockChatBotService.callBotApi).not.toHaveBeenCalled();
      expect(result).toEqual({ incomingChat: { Id: 'chat-skip-1' } });
      if (expectPush) {
        expect(mockWebPushService.sendPushNotificationToAgents).toHaveBeenCalled();
      } else {
        expect(mockWebPushService.sendPushNotificationToAgents).not.toHaveBeenCalled();
      }
    });
  });

  describe('SSE real-time chat stream', () => {
    it('should emit new_message events only for the matching activityId', () => {
      const received: any[] = [];
      const sub = service.getChatStream('act-sse-1').subscribe((ev) => received.push(ev));

      service.emitChatEvent('act-sse-1', 'new_message', { Id: 'm1', Content: 'Hi' });
      service.emitChatEvent('act-other', 'new_message', { Id: 'm2', Content: 'Ignore' });
      service.emitChatEvent('act-sse-1', 'new_message', { Id: 'm3', Content: 'Bot reply' });

      sub.unsubscribe();

      expect(received).toEqual([
        { type: 'new_message', data: { Id: 'm1', Content: 'Hi' } },
        { type: 'new_message', data: { Id: 'm3', Content: 'Bot reply' } },
      ]);
    });
  });

  describe('Message Read & Delivery Status Tracking', () => {
    it('should mark unread customer messages as read and emit messages_read SSE event', async () => {
      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-read-1',
        Agent_Id: 'agent-1',
        Status: 3,
      });
      mockChatRepo.update = jest.fn().mockResolvedValueOnce([2]);

      const received: any[] = [];
      const sub = service.getChatStream('act-read-1').subscribe((ev) => received.push(ev));

      const res = await service.markMessagesAsRead(
        { chat_activity_id: 'act-read-1' },
        { id: 'agent-1', user_type: 'agent' },
      );

      sub.unsubscribe();

      expect(res).toEqual({
        success: true,
        updatedCount: 2,
        message: 'Messages marked as read',
      });
      expect(mockChatRepo.update).toHaveBeenCalledWith(
        expect.objectContaining({ Is_Read: true, Read_By: 'agent-1' }),
        expect.objectContaining({
          where: expect.objectContaining({
            Activity_Id: 'act-read-1',
            User_type: 'customer',
            Is_Read: false,
          }),
        }),
      );
      expect(received).toHaveLength(1);
      expect(received[0].type).toBe('messages_read');
    });

    it('should advance delivery status monotonically and ignore out-of-order older statuses', async () => {
      mockChatRepo.findOne = jest
        .fn()
        .mockResolvedValueOnce({
          Id: 'chat-1',
          Activity_Id: 'act-status-1',
          Delivery_Status: 'read',
        })
        .mockResolvedValueOnce({
          Id: 'chat-2',
          Activity_Id: 'act-status-1',
          Delivery_Status: 'sent',
        });
      mockChatRepo.update = jest.fn().mockResolvedValue([1]);

      const received: any[] = [];
      const sub = service.getChatStream('act-status-1').subscribe((ev) => received.push(ev));

      await service.processWhatsAppStatusUpdates([
        { messageId: 'wamid-old', status: 'delivered', timestamp: '1700000100' },
        { messageId: 'wamid-advance', status: 'read', timestamp: '1700000200' },
      ]);

      sub.unsubscribe();

      expect(mockChatRepo.update).toHaveBeenCalledTimes(1);
      expect(mockChatRepo.update).toHaveBeenCalledWith(
        expect.objectContaining({ Delivery_Status: 'read' }),
        { where: { Id: 'chat-2' } },
      );
      expect(received).toHaveLength(1);
      expect(received[0]).toEqual(
        expect.objectContaining({
          type: 'message_status',
          data: expect.objectContaining({
            messageId: 'wamid-advance',
            status: 'read',
          }),
        }),
      );
    });
  });

  describe('Inbound WhatsApp Media (image & audio)', () => {
    it('should download image media, save MinIO Media_Url, and format push notification when HUMAN_ACTIVE', async () => {
      const whatsAppSvc = service['whatsAppService'];
      jest.spyOn(whatsAppSvc, 'downloadMedia').mockResolvedValueOnce({
        filePath: '/mnt/minio/nec-bot/act-media-1/wamid-img-1.jpg',
        fileSlug: 'act-media-1/wamid-img-1.jpg',
        relativeKey: 'act-media-1/wamid-img-1.jpg',
        mediaBaseUrl: 'https://minio.example.com/nec-bot',
        mediaUrl: 'https://minio.example.com/nec-bot/act-media-1/wamid-img-1.jpg',
        mimeType: 'image/jpeg',
        sha256: 'abc123',
        size: 1024,
      });

      mockCustomerRepo.findOne.mockResolvedValueOnce({
        Id: 'cust-media-1',
        Name: 'Alice',
        Phone_Number: '8801711111111',
        WhatsApp_Id: 8801711111111,
      });
      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-media-1',
        Customer_Id: 'cust-media-1',
        Agent_Id: 'agent-1',
        Status: 3, // HUMAN_ACTIVE
      });
      mockChatRepo.create.mockResolvedValueOnce({
        Id: 'chat-media-1',
        Type: 'image',
        Media_Url: 'https://minio.example.com/nec-bot/act-media-1/wamid-img-1.jpg',
      });

      const res = await service.processWhatsAppMessage({
        sender: '8801711111111',
        body: 'Check this',
        messageId: 'wamid-img-1',
        timestamp: '1700000100',
        type: 'image',
        media: { id: 'media-img-1', mimeType: 'image/jpeg' },
      });

      expect(whatsAppSvc.downloadMedia).toHaveBeenCalledWith(
        'media-img-1',
        'act-media-1',
        'wamid-img-1',
      );
      expect(mockChatRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Type: 'image',
          Content: 'Check this',
          Media_Id: 'media-img-1',
          Media_Url: 'act-media-1/wamid-img-1.jpg',
          Media_Size: 1024,
        }),
      );
      expect(mockWebPushService.sendPushNotificationToAgents).toHaveBeenCalledWith(
        ['agent-1'],
        expect.objectContaining({ body: '📷 Image: Check this' }),
      );
      expect(res.incomingChat.Id).toBe('chat-media-1');
    });

    it('should still persist audio message with Media_Url null when downloadMedia fails', async () => {
      const whatsAppSvc = service['whatsAppService'];
      jest
        .spyOn(whatsAppSvc, 'downloadMedia')
        .mockRejectedValueOnce(new Error('Meta API timeout'));

      mockCustomerRepo.findOne.mockResolvedValueOnce({
        Id: 'cust-media-2',
        Name: 'Bob',
        Phone_Number: '8801722222222',
        WhatsApp_Id: 8801722222222,
      });
      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-media-2',
        Customer_Id: 'cust-media-2',
        Agent_Id: 'agent-1',
        Status: 3, // HUMAN_ACTIVE
      });
      mockChatRepo.create.mockResolvedValueOnce({
        Id: 'chat-media-2',
        Type: 'audio',
        Media_Url: null,
      });

      await service.processWhatsAppMessage({
        sender: '8801722222222',
        body: '',
        messageId: 'wamid-aud-1',
        timestamp: '1700000200',
        type: 'audio',
        media: { id: 'media-aud-1', mimeType: 'audio/ogg', isVoice: true },
      });

      expect(mockChatRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Type: 'audio',
          Content: '[Audio]',
          Media_Id: 'media-aud-1',
          Media_Url: null,
          Is_Voice: true,
        }),
      );
    });

    it('should escalate to HUMAN_ACTIVE and skip ChatBot API on inbound image in AI mode', async () => {
      const whatsAppSvc = service['whatsAppService'];
      jest.spyOn(whatsAppSvc, 'downloadMedia').mockResolvedValueOnce({
        filePath: '/tmp/act-ai-img/wamid-ai-img.jpg',
        fileSlug: 'act-ai-img/wamid-ai-img.jpg',
        relativeKey: 'act-ai-img/wamid-ai-img.jpg',
        mediaBaseUrl: null,
        mediaUrl: null,
        mimeType: 'image/jpeg',
        sha256: 'abc',
        size: 512,
      });
      const escalateSpy = jest
        .spyOn(whatsAppSvc, 'escalateToHumanAgents')
        .mockResolvedValueOnce(undefined);
      const botSpy = jest.spyOn(service as any, 'callBotApi');

      mockCustomerRepo.findOne.mockResolvedValueOnce({
        Id: 'cust-ai-img',
        Name: 'Charlie',
        Phone_Number: '8801733333333',
        WhatsApp_Id: 8801733333333,
      });
      const aiActivity = {
        Activity_Id: 'act-ai-img',
        Customer_Id: 'cust-ai-img',
        Status: 2, // AI_ACTIVE
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(aiActivity);
      mockChatRepo.create.mockResolvedValueOnce({
        Id: 'chat-ai-img',
        Activity_Id: 'act-ai-img',
        Type: 'image',
        Media_Url: 'act-ai-img/wamid-ai-img.jpg',
      });

      const res = await service.processWhatsAppMessage({
        sender: '8801733333333',
        body: '',
        messageId: 'wamid-ai-img',
        timestamp: '1700000300',
        type: 'image',
        media: { id: 'media-ai-img', mimeType: 'image/jpeg' },
      });

      expect(escalateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          chatActivity: aiActivity,
          customerName: 'Charlie',
          customerPhone: '8801733333333',
          activityId: 'act-ai-img',
          customerMessage: '[Customer sent an image]',
        }),
      );
      expect(botSpy).not.toHaveBeenCalled();
      expect(res.incomingChat.Id).toBe('chat-ai-img');
    });

    it('should escalate to HUMAN_ACTIVE and skip ChatBot API on inbound audio in AI mode', async () => {
      const whatsAppSvc = service['whatsAppService'];
      jest.spyOn(whatsAppSvc, 'downloadMedia').mockResolvedValueOnce({
        filePath: '/tmp/act-ai-aud/wamid-ai-aud.ogg',
        fileSlug: 'act-ai-aud/wamid-ai-aud.ogg',
        relativeKey: 'act-ai-aud/wamid-ai-aud.ogg',
        mediaBaseUrl: null,
        mediaUrl: null,
        mimeType: 'audio/ogg',
        sha256: 'def',
        size: 1024,
      });
      const escalateSpy = jest
        .spyOn(whatsAppSvc, 'escalateToHumanAgents')
        .mockResolvedValueOnce(undefined);
      const botSpy = jest.spyOn(service as any, 'callBotApi');

      mockCustomerRepo.findOne.mockResolvedValueOnce({
        Id: 'cust-ai-aud',
        Name: 'Dana',
        Phone_Number: '8801744444444',
        WhatsApp_Id: 8801744444444,
      });
      const aiActivity = {
        Activity_Id: 'act-ai-aud',
        Customer_Id: 'cust-ai-aud',
        Status: 2, // AI_ACTIVE
      };
      mockChatActivityRepo.findOne.mockResolvedValueOnce(aiActivity);
      mockChatRepo.create.mockResolvedValueOnce({
        Id: 'chat-ai-aud',
        Activity_Id: 'act-ai-aud',
        Type: 'audio',
        Media_Url: 'act-ai-aud/wamid-ai-aud.ogg',
      });

      const res = await service.processWhatsAppMessage({
        sender: '8801744444444',
        body: '',
        messageId: 'wamid-ai-aud',
        timestamp: '1700000400',
        type: 'audio',
        media: { id: 'media-ai-aud', mimeType: 'audio/ogg', isVoice: true },
      });

      expect(escalateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          chatActivity: aiActivity,
          customerName: 'Dana',
          customerPhone: '8801744444444',
          activityId: 'act-ai-aud',
          customerMessage: '[Customer sent a voice message]',
        }),
      );
      expect(botSpy).not.toHaveBeenCalled();
      expect(res.incomingChat.Id).toBe('chat-ai-aud');
    });
  });

  describe('getMediaFilePath (Authenticated Media Serving)', () => {
    it('should resolve filePath and mimeType for authorized admin', async () => {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nec-media-serve-'));
      process.env.WHATSAPP_MEDIA_DIR = tempRoot;

      const actDir = path.join(tempRoot, 'act-serve-1');
      await fs.promises.mkdir(actDir, { recursive: true });
      const filePath = path.join(actDir, 'wamid.1.jpg');
      await fs.promises.writeFile(filePath, Buffer.from('img-bytes'));

      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-serve-1',
        Status: 3,
      });
      mockChatRepo.findOne.mockResolvedValueOnce({
        Media_Mime_Type: 'image/jpeg',
      });

      const res = await service.getMediaFilePath('act-serve-1', 'wamid.1.jpg', {
        id: 'admin-1',
        user_type: 'admin',
      });

      await fs.promises.rm(tempRoot, { recursive: true, force: true });

      expect(res).toEqual({
        filePath,
        mimeType: 'image/jpeg',
      });
    });

    it('should reject path traversal attempts with BadRequestException', async () => {
      await expect(
        service.getMediaFilePath('act-serve-1', '../secret.txt', {
          id: 'admin-1',
          user_type: 'admin',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException when media file does not exist on disk', async () => {
      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-serve-2',
        Status: 3,
      });

      await expect(
        service.getMediaFilePath('act-serve-2', 'missing.jpg', {
          id: 'admin-1',
          user_type: 'admin',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should expand Media_Url slug to full media link in getChatList and getChatDetails', async () => {
      process.env.MEDIA_BASE_URL = 'http://localhost:5001/nbapi/media';

      mockChatActivityRepo.findAll = jest.fn().mockResolvedValueOnce([
        {
          Activity_Id: 'act-link-1',
          Status: 3,
          toJSON: () => ({ Activity_Id: 'act-link-1', Status: 3 }),
        },
      ]);
      mockChatActivityRepo.count = jest.fn().mockResolvedValueOnce(1);
      mockChatRepo.findAll = jest.fn().mockResolvedValueOnce([
        {
          Id: 'c1',
          Activity_Id: 'act-link-1',
          Type: 'image',
          Media_Url: 'act-link-1/wamid.1.jpg',
        },
      ]);

      const listRes = await service.getChatList(1, 10, 'human_active');
      expect(listRes.data[0].last_chat.Media_Url).toBe(
        'http://localhost:5001/nbapi/media/act-link-1/wamid.1.jpg',
      );

      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-link-1',
        Status: 3,
        toJSON: () => ({
          Activity_Id: 'act-link-1',
          Status: 3,
          chats: [
            {
              Id: 'c1',
              Type: 'audio',
              Media_Url: 'act-link-1/wamid.2.ogg',
            },
          ],
        }),
      });

      const detailsRes = await service.getChatDetails('act-link-1', {
        id: 'admin-1',
        user_type: 'admin',
      });
      expect(detailsRes.data.chats[0].Media_Url).toBe(
        'http://localhost:5001/nbapi/media/act-link-1/wamid.2.ogg',
      );
    });

    it('should return audio preview metadata in getChatList and fallback MIME types in getMediaFilePath', async () => {
      process.env.MEDIA_BASE_URL = 'http://localhost:5001/nbapi/media';

      mockChatActivityRepo.findAll = jest.fn().mockResolvedValueOnce([
        {
          Activity_Id: 'act-audio-1',
          Status: 3,
          toJSON: () => ({ Activity_Id: 'act-audio-1', Status: 3 }),
        },
      ]);
      mockChatActivityRepo.count = jest.fn().mockResolvedValueOnce(1);
      mockChatRepo.findAll = jest.fn().mockResolvedValueOnce([
        {
          Id: 'c-aud-1',
          Activity_Id: 'act-audio-1',
          Type: 'audio',
          Media_Url: 'act-audio-1/voice.ogg',
          Media_Mime_Type: 'audio/ogg; codecs=opus',
          Is_Voice: true,
        },
      ]);

      const listRes = await service.getChatList(1, 10, 'human_active');
      expect(listRes.data[0].last_chat).toEqual(
        expect.objectContaining({
          Type: 'audio',
          Is_Voice: true,
          Media_Mime_Type: 'audio/ogg; codecs=opus',
          Media_Url: 'http://localhost:5001/nbapi/media/act-audio-1/voice.ogg',
        }),
      );

      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nec-audio-mime-'));
      process.env.WHATSAPP_MEDIA_DIR = tempRoot;

      const actDir = path.join(tempRoot, 'act-audio-1');
      await fs.promises.mkdir(actDir, { recursive: true });
      const oggPath = path.join(actDir, 'voice.ogg');
      const mp3Path = path.join(actDir, 'clip.mp3');
      await fs.promises.writeFile(oggPath, Buffer.from('ogg'));
      await fs.promises.writeFile(mp3Path, Buffer.from('mp3'));

      // 1. Null Media_Mime_Type falls back by extension (.ogg -> audio/ogg)
      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-audio-1',
        Status: 3,
      });
      mockChatRepo.findOne.mockResolvedValueOnce({
        Media_Mime_Type: null,
      });
      const oggRes = await service.getMediaFilePath('act-audio-1', 'voice.ogg', {
        id: 'admin-1',
        user_type: 'admin',
      });
      expect(oggRes).toEqual({ filePath: oggPath, mimeType: 'audio/ogg' });

      // 2. Codec parameter is stripped from Media_Mime_Type
      mockChatActivityRepo.findOne.mockResolvedValueOnce({
        Activity_Id: 'act-audio-1',
        Status: 3,
      });
      mockChatRepo.findOne.mockResolvedValueOnce({
        Media_Mime_Type: 'audio/mpeg; codecs=mp3',
      });
      const mp3Res = await service.getMediaFilePath('act-audio-1', 'clip.mp3', {
        id: 'admin-1',
        user_type: 'admin',
      });
      expect(mp3Res).toEqual({ filePath: mp3Path, mimeType: 'audio/mpeg' });

      await fs.promises.rm(tempRoot, { recursive: true, force: true });
    });
  });
});
