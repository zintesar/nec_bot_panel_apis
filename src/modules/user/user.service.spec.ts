import { Test, TestingModule } from '@nestjs/testing';
import { UserService } from './user.service';
import {
  CHAT_ACTIVITY_REPOSITORY,
  CUSTOMER_REPOSITORY,
  DATABASE_CONNECTION,
  USER_REPOSITORY,
  USER_TEMP_REPOSITORY,
} from '../../config/constants';
import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

jest.mock('../../config/winstonLog', () => ({
  winstonLog: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

describe('UserService - Agent Profiles', () => {
  let service: UserService;

  const mockUserRepo = {
    findAndCountAll: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    destroy: jest.fn(),
  };

  const mockUserTempRepo = {
    create: jest.fn(),
    findOne: jest.fn(),
    findAll: jest.fn(),
    findAndCountAll: jest.fn(),
    update: jest.fn(),
    destroy: jest.fn(),
  };

  const mockChatActivityRepo = {
    findAll: jest.fn(),
  };

  const mockCustomerRepo = {
    findAll: jest.fn(),
  };

  const mockDb = {};

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: USER_REPOSITORY,
          useValue: mockUserRepo,
        },
        {
          provide: USER_TEMP_REPOSITORY,
          useValue: mockUserTempRepo,
        },
        {
          provide: CHAT_ACTIVITY_REPOSITORY,
          useValue: mockChatActivityRepo,
        },
        {
          provide: CUSTOMER_REPOSITORY,
          useValue: mockCustomerRepo,
        },
        {
          provide: DATABASE_CONNECTION,
          useValue: mockDb,
        },
      ],
    }).compile();

    service = module.get<UserService>(UserService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getAgentProfileList', () => {
    it('should return empty list when no agents exist', async () => {
      mockUserRepo.findAndCountAll.mockResolvedValue({
        rows: [],
        count: 0,
      });

      const result = await service.getAgentProfileList({
        page: 1,
        limit: 15,
      });

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
      expect(result.pagination.total).toBe(0);
    });

    it('should return populated agent profile list with workload stats and latest activity', async () => {
      const mockAgents = [
        {
          Id: 'agent-1',
          User_Id: 'AGENT01',
          Name: 'Agent Smith',
          Email: 'smith@example.com',
          User_Type: 'agent',
          Phone_Number: '+1234567890',
          WhatsApp_Id: 1234567890,
        },
      ];

      mockUserRepo.findAndCountAll.mockResolvedValue({
        rows: mockAgents,
        count: 1,
      });

      mockChatActivityRepo.findAll.mockResolvedValue([
        {
          Activity_Id: 'act-1',
          Customer_Id: 'cust-1',
          Agent_Id: 'agent-1',
          Status: 3, // HUMAN_ACTIVE
          Started_At: new Date('2026-11-09T11:00:00Z'),
          Human_Takeover_At: new Date('2026-11-09T11:05:00Z'),
          customer: {
            Id: 'cust-1',
            Name: 'Alice Customer',
            Phone_Number: '+1987654321',
          },
        },
      ]);

      const result = await service.getAgentProfileList({
        page: 1,
        limit: 15,
      });

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].id).toBe('agent-1');
      expect(result.data[0].user_id).toBe('AGENT01');
      expect(result.data[0].name).toBe('Agent Smith');
      expect(result.data[0].workload_status).toBe('busy');
      expect(result.data[0].stats.total_chats).toBe(1);
      expect(result.data[0].stats.active_chats).toBe(1);
      expect(result.data[0].stats.resolved_chats).toBe(0);
      expect(result.data[0].latest_activity.customer.name).toBe('Alice Customer');
      expect(result.pagination.total).toBe(1);
    });
  });

  describe('getAgentProfileById', () => {
    it('should throw NotFoundException when agent does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValue(null);

      await expect(service.getAgentProfileById('non-existent')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return agent profile by UUID or User_Id with chat activity breakdown', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        Id: 'agent-1',
        User_Id: 'AGENT01',
        Name: 'Agent Smith',
        Email: 'smith@example.com',
        User_Type: 'agent',
        Phone_Number: '+1234567890',
        WhatsApp_Id: 1234567890,
      });

      mockChatActivityRepo.findAll.mockResolvedValue([
        {
          Activity_Id: 'act-1',
          Agent_Id: 'agent-1',
          Status: 3,
          Started_At: new Date('2026-11-09T11:00:00Z'),
          customer: {
            Id: 'cust-1',
            Name: 'Alice',
          },
        },
        {
          Activity_Id: 'act-2',
          Agent_Id: 'agent-1',
          Status: 1,
          Started_At: new Date('2026-11-09T09:00:00Z'),
          customer: {
            Id: 'cust-2',
            Name: 'Bob',
          },
        },
      ]);

      const result = await service.getAgentProfileById('AGENT01');

      expect(result.success).toBe(true);
      expect(result.data.id).toBe('agent-1');
      expect(result.data.stats.total_chats).toBe(2);
      expect(result.data.stats.active_chats).toBe(1);
      expect(result.data.stats.resolved_chats).toBe(1);
      expect(result.data.active_chats).toHaveLength(1);
      expect(result.data.recent_resolved_chats).toHaveLength(1);
    });
  });

  describe('Maker-Checker Agent Workflow', () => {
    it('submitAgentCreate should stage request in User_Temp with PENDING status', async () => {
      mockUserRepo.findOne.mockResolvedValue(null);
      mockUserTempRepo.findOne.mockResolvedValue(null);
      mockUserTempRepo.create.mockResolvedValue({
        Id: 'temp-1',
        Action_Type: 'CREATE',
        Status: 'PENDING',
        Name: 'Agent Cooper',
        Email: 'cooper@fbi.gov',
        User_Id: 'AGENT99',
        Created_By: 'admin-maker',
        Created_At: new Date(),
      });

      const result = await service.submitAgentCreate(
        {
          name: 'Agent Cooper',
          email: 'cooper@fbi.gov',
          password: 'SecretPassword123',
          user_id: 'AGENT99',
        },
        { User_Id: 'admin-maker' },
      );

      expect(result.success).toBe(true);
      expect(result.data.temp_id).toBe('temp-1');
      expect(result.data.status).toBe('PENDING');
      expect(mockUserTempRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Action_Type: 'CREATE',
          Status: 'PENDING',
          Email: 'cooper@fbi.gov',
          Created_By: 'admin-maker',
        }),
      );
    });

    it('getMyPendingMakerCheckerList should return pending requests submitted by current user', async () => {
      mockUserTempRepo.findAndCountAll.mockResolvedValue({
        count: 1,
        rows: [
          {
            Id: 'temp-my-1',
            Action_Type: 'CREATE',
            Status: 'PENDING',
            Created_By: 'admin-1',
          },
        ],
      });

      const result = await service.getMyPendingMakerCheckerList(
        { user_id: 'admin-1' },
        { page: 1, limit: 10 },
      );

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].Created_By).toBe('admin-1');
      expect(mockUserTempRepo.findAndCountAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            Status: 'PENDING',
          }),
        }),
      );
    });

    it('getOthersPendingMakerCheckerList should return pending requests submitted by others', async () => {
      mockUserTempRepo.findAndCountAll.mockResolvedValue({
        count: 2,
        rows: [
          {
            Id: 'temp-other-1',
            Action_Type: 'UPDATE',
            Status: 'PENDING',
            Created_By: 'admin-2',
          },
        ],
      });

      const result = await service.getOthersPendingMakerCheckerList(
        { user_id: 'admin-1' },
        { page: 1, limit: 10 },
      );

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      expect(mockUserTempRepo.findAndCountAll).toHaveBeenCalled();
    });

    it('getPendingMakerCheckerList should determine from token whether requests are my or others', async () => {
      mockUserTempRepo.findAndCountAll.mockResolvedValue({
        count: 2,
        rows: [
          {
            Id: 'temp-1',
            Action_Type: 'CREATE',
            Status: 'PENDING',
            Created_By: 'admin-1',
          },
          {
            Id: 'temp-2',
            Action_Type: 'UPDATE',
            Status: 'PENDING',
            Created_By: 'admin-2',
          },
        ],
      });

      const user = { user_id: 'admin-1' };
      const query = { page: 1, limit: 10 };
      const result = await service.getPendingMakerCheckerList(query, user);

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(2);
      expect(result.data[0].is_my_request).toBe(true);
      expect(result.data[0].can_approve).toBe(false);
      expect(result.data[1].is_my_request).toBe(false);
      expect(result.data[1].can_approve).toBe(true);
      expect(result.my_pending).toHaveLength(1);
      expect(result.others_pending).toHaveLength(1);
      expect(result.counts).toEqual({ total: 2, my_pending: 1, others_pending: 1 });
    });

    it('submitAgentUpdate should stage update in User_Temp', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        Id: 'agent-1',
        Name: 'Old Name',
        Email: 'agent@test.com',
        Password: 'old-hash',
        User_Type: 'agent',
      });
      mockUserTempRepo.create.mockResolvedValue({
        Id: 'temp-update-1',
        Target_User_Id: 'agent-1',
        Action_Type: 'UPDATE',
        Status: 'PENDING',
        Created_By: 'admin-maker',
        Updated_By: 'admin-maker',
        Created_At: new Date(),
        Updated_At: new Date(),
      });

      const result = await service.submitAgentUpdate(
        'agent-1',
        { name: 'New Name' },
        { User_Id: 'admin-maker' },
      );

      expect(result.success).toBe(true);
      expect(result.data.temp_id).toBe('temp-update-1');
      expect(mockUserTempRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Target_User_Id: 'agent-1',
          Action_Type: 'UPDATE',
          Name: 'New Name',
        }),
      );
    });

    it('submitAgentDelete should stage delete in User_Temp', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        Id: 'agent-1',
        Name: 'Agent Bob',
        Email: 'bob@test.com',
        User_Type: 'agent',
      });
      mockUserTempRepo.create.mockResolvedValue({
        Id: 'temp-del-1',
        Target_User_Id: 'agent-1',
        Action_Type: 'DELETE',
        Status: 'PENDING',
        Created_By: 'admin-maker',
        Created_At: new Date(),
        Remarks: 'Retiring',
      });

      const result = await service.submitAgentDelete(
        'agent-1',
        { User_Id: 'admin-maker' },
        { remarks: 'Retiring' },
      );

      expect(result.success).toBe(true);
      expect(result.data.temp_id).toBe('temp-del-1');
      expect(result.data.action).toBe('DELETE');
    });

    it('approveAgentRequest should commit CREATE to Users and enforce maker !== checker', async () => {
      const mockTemp = {
        Id: 'temp-create-1',
        Action_Type: 'CREATE',
        Status: 'PENDING',
        Name: 'New Agent',
        Email: 'new@test.com',
        Password: 'hashed-password',
        User_Type: 'agent',
        User_Id: 'AGENT10',
        Created_By: 'maker-user',
        Created_At: new Date('2026-11-15T10:00:00Z'),
        update: jest.fn(),
      };
      mockUserTempRepo.findOne.mockResolvedValue(mockTemp);
      mockUserRepo.create.mockResolvedValue({
        Id: 'user-new-1',
        Name: 'New Agent',
        Email: 'new@test.com',
      });

      // Same user cannot approve (maker === checker)
      await expect(
        service.approveAgentRequest('temp-create-1', { User_Id: 'maker-user' }),
      ).rejects.toThrow(BadRequestException);

      // Distinct checker approves
      const result = await service.approveAgentRequest('temp-create-1', {
        User_Id: 'checker-user',
      });

      expect(result.success).toBe(true);
      expect(mockUserRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          Name: 'New Agent',
          Email: 'new@test.com',
          Created_By: 'maker-user',
          Approved_By: 'checker-user',
        }),
      );
      expect(mockTemp.update).toHaveBeenCalledWith(
        expect.objectContaining({
          Status: 'APPROVED',
          Approved_By: 'checker-user',
        }),
      );
    });

    it('rejectAgentRequest should mark User_Temp as REJECTED without modifying Users table', async () => {
      const mockTemp = {
        Id: 'temp-to-reject',
        Action_Type: 'CREATE',
        Status: 'PENDING',
        Remarks: null,
        update: jest.fn(),
      };
      mockUserTempRepo.findOne.mockResolvedValue(mockTemp);

      const result = await service.rejectAgentRequest(
        'temp-to-reject',
        { User_Id: 'checker-user' },
        { remarks: 'Rejected due to incomplete verification' },
      );

      expect(result.success).toBe(true);
      expect(mockTemp.update).toHaveBeenCalledWith(
        expect.objectContaining({
          Status: 'REJECTED',
          Approved_By: 'checker-user',
          Remarks: 'Rejected due to incomplete verification',
        }),
      );
      expect(mockUserRepo.create).not.toHaveBeenCalled();
      expect(mockUserRepo.update).not.toHaveBeenCalled();
      expect(mockUserRepo.destroy).not.toHaveBeenCalled();
    });
  });

  describe('changePassword', () => {
    it('should successfully update password, increment Token_Version, and return success', async () => {
      const currentHashed = await bcrypt.hash('OldPassword123', 10);
      const mockUser = {
        Id: 'user-uuid-1',
        User_Id: 'AGENT01',
        Password: currentHashed,
        Token_Version: 1,
        update: jest.fn().mockResolvedValue(true),
      };
      mockUserRepo.findOne.mockResolvedValue(mockUser);

      const result = await service.changePassword('user-uuid-1', {
        current_password: 'OldPassword123',
        new_password: 'NewPassword456',
      });

      expect(result.success).toBe(true);
      expect(result.message).toBe('Password changed successfully');
      expect(mockUser.update).toHaveBeenCalledWith(
        expect.objectContaining({
          Token_Version: 2,
          Updated_By: 'AGENT01',
        }),
      );
    });

    it('should throw UnauthorizedException when userId is missing', async () => {
      await expect(
        service.changePassword('', {
          current_password: 'Old',
          new_password: 'NewPassword123',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw NotFoundException when user is not found', async () => {
      mockUserRepo.findOne.mockResolvedValue(null);

      await expect(
        service.changePassword('nonexistent-id', {
          current_password: 'OldPassword123',
          new_password: 'NewPassword456',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException when current password does not match', async () => {
      const currentHashed = await bcrypt.hash('CorrectPassword123', 10);
      mockUserRepo.findOne.mockResolvedValue({
        Id: 'user-uuid-1',
        Password: currentHashed,
      });

      await expect(
        service.changePassword('user-uuid-1', {
          current_password: 'WrongPassword',
          new_password: 'NewPassword456',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when new password is the same as current password', async () => {
      const currentHashed = await bcrypt.hash('SamePassword123', 10);
      mockUserRepo.findOne.mockResolvedValue({
        Id: 'user-uuid-1',
        Password: currentHashed,
      });

      await expect(
        service.changePassword('user-uuid-1', {
          current_password: 'SamePassword123',
          new_password: 'SamePassword123',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when new password is less than 6 characters', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        Id: 'user-uuid-1',
        Password: 'hash',
      });

      await expect(
        service.changePassword('user-uuid-1', {
          current_password: 'Old',
          new_password: '123',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});

