import { Test, TestingModule } from '@nestjs/testing';
import { AgentController } from './agent.controller';
import { UserService } from './user.service';

describe('AgentController', () => {
  let controller: AgentController;
  let service: UserService;

  const mockUserService = {
    getAgentProfileList: jest.fn(),
    getAgentProfileById: jest.fn(),
    submitAgentCreate: jest.fn(),
    submitAgentUpdate: jest.fn(),
    submitAgentDelete: jest.fn(),
    getMyPendingMakerCheckerList: jest.fn(),
    getOthersPendingMakerCheckerList: jest.fn(),
    getPendingMakerCheckerList: jest.fn(),
    approveAgentRequest: jest.fn(),
    rejectAgentRequest: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AgentController],
      providers: [
        {
          provide: UserService,
          useValue: mockUserService,
        },
      ],
    }).compile();

    controller = module.get<AgentController>(AgentController);
    service = module.get<UserService>(UserService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should delegate getAgentProfileList to UserService', async () => {
    const mockResponse = {
      success: true,
      data: [],
      pagination: { page: 1, limit: 15, total: 0, totalPages: 0 },
    };
    mockUserService.getAgentProfileList.mockResolvedValue(mockResponse);

    const result = await controller.getAgentProfileList({ page: 1, limit: 15 });
    expect(result).toBe(mockResponse);
    expect(mockUserService.getAgentProfileList).toHaveBeenCalledWith({
      page: 1,
      limit: 15,
    });
  });

  it('should delegate getAgentProfileById to UserService', async () => {
    const mockProfile = {
      success: true,
      data: { id: 'agent-1', user_id: 'AGENT01', name: 'Bob' },
    };
    const mockUser = { Id: 'agent-1', User_Id: 'AGENT01', Name: 'Bob' };
    mockUserService.getAgentProfileById.mockResolvedValue(mockProfile);

    const result = await controller.getAgentProfileById({ user: mockUser });
    expect(result).toBe(mockProfile);
    expect(mockUserService.getAgentProfileById).toHaveBeenCalledWith(mockUser);
  });

  it('should delegate createAgent to UserService.submitAgentCreate', async () => {
    const mockRes = { success: true, temp_id: 'temp-1' };
    mockUserService.submitAgentCreate.mockResolvedValue(mockRes);

    const dto = { name: 'Agent', email: 'agent@test.com', password: 'password123' };
    const req = { user: { id: 'admin-1', user_type: 'admin' } };

    const result = await controller.createAgent(dto, req);
    expect(result).toBe(mockRes);
    expect(mockUserService.submitAgentCreate).toHaveBeenCalledWith(dto, req.user);
  });

  it('should delegate updateAgent to UserService.submitAgentUpdate', async () => {
    const mockRes = { success: true, temp_id: 'temp-2' };
    mockUserService.submitAgentUpdate.mockResolvedValue(mockRes);

    const dto = { name: 'Agent Updated' };
    const req = { user: { id: 'admin-1', user_type: 'admin' } };

    const result = await controller.updateAgent('agent-1', dto, req);
    expect(result).toBe(mockRes);
    expect(mockUserService.submitAgentUpdate).toHaveBeenCalledWith('agent-1', dto, req.user);
  });

  it('should delegate deleteAgent to UserService.submitAgentDelete', async () => {
    const mockRes = { success: true, temp_id: 'temp-3' };
    mockUserService.submitAgentDelete.mockResolvedValue(mockRes);

    const actionDto = { remarks: 'Decommissioning' };
    const req = { user: { id: 'admin-1', user_type: 'admin' } };

    const result = await controller.deleteAgent('agent-1', actionDto, req);
    expect(result).toBe(mockRes);
    expect(mockUserService.submitAgentDelete).toHaveBeenCalledWith('agent-1', req.user, actionDto);
  });

  it('should delegate getMyPendingMakerCheckerList to UserService', async () => {
    const mockRes = { success: true, data: [] };
    mockUserService.getMyPendingMakerCheckerList.mockResolvedValue(mockRes);

    const query = { page: 1, limit: 10, action: 'CREATE' };
    const req = { user: { id: 'maker-1', user_type: 'admin' } };
    const result = await controller.getMyPendingMakerCheckerList(query, req);
    expect(result).toBe(mockRes);
    expect(mockUserService.getMyPendingMakerCheckerList).toHaveBeenCalledWith(req.user, query);
  });

  it('should delegate getOthersPendingMakerCheckerList to UserService', async () => {
    const mockRes = { success: true, data: [] };
    mockUserService.getOthersPendingMakerCheckerList.mockResolvedValue(mockRes);

    const query = { page: 1, limit: 10, action: 'CREATE' };
    const req = { user: { id: 'checker-1', user_type: 'admin' } };
    const result = await controller.getOthersPendingMakerCheckerList(query, req);
    expect(result).toBe(mockRes);
    expect(mockUserService.getOthersPendingMakerCheckerList).toHaveBeenCalledWith(req.user, query);
  });

  it('should delegate getPendingMakerCheckerList to UserService', async () => {
    const mockRes = { success: true, data: [] };
    mockUserService.getPendingMakerCheckerList.mockResolvedValue(mockRes);

    const query = { page: 1, limit: 10, action: 'CREATE' };
    const req = { user: { id: 'admin-1', user_type: 'admin' } };
    const result = await controller.getPendingMakerCheckerList(query, req);
    expect(result).toBe(mockRes);
    expect(mockUserService.getPendingMakerCheckerList).toHaveBeenCalledWith(query, req.user);
  });

  it('should delegate approveAgent to UserService.approveAgentRequest', async () => {
    const mockRes = { success: true, message: 'Approved' };
    mockUserService.approveAgentRequest.mockResolvedValue(mockRes);

    const req = { user: { id: 'checker-1', user_type: 'admin' } };
    const result = await controller.approveAgent('temp-1', req);
    expect(result).toBe(mockRes);
    expect(mockUserService.approveAgentRequest).toHaveBeenCalledWith('temp-1', req.user);
  });

  it('should delegate rejectAgent to UserService.rejectAgentRequest', async () => {
    const mockRes = { success: true, message: 'Rejected' };
    mockUserService.rejectAgentRequest.mockResolvedValue(mockRes);

    const actionDto = { remarks: 'Invalid data' };
    const req = { user: { id: 'checker-1', user_type: 'admin' } };
    const result = await controller.rejectAgent('temp-1', actionDto, req);
    expect(result).toBe(mockRes);
    expect(mockUserService.rejectAgentRequest).toHaveBeenCalledWith('temp-1', req.user, actionDto);
  });
});

