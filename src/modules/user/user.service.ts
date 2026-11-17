import {
  Injectable,
  Inject,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { Op } from 'sequelize';
import * as bcrypt from 'bcryptjs';
import {
  ChatActivityModel,
  ChatActivityStatus,
  CustomerModel,
  UserModel,
  UserTempModel,
  MakerCheckerAction,
  MakerCheckerStatus,
} from '../../models';
import {
  USER_REPOSITORY,
  USER_TEMP_REPOSITORY,
  CHAT_ACTIVITY_REPOSITORY,
  CUSTOMER_REPOSITORY,
  DATABASE_CONNECTION,
} from '../../config/constants';
import { Sequelize } from 'sequelize-typescript';
import {
  AgentProfileQueryDto,
  CreateAgentDto,
  UpdateAgentDto,
  MakerCheckerActionDto,
  PendingMakerCheckerQueryDto,
} from '../../dto/agent.dto';
import { ChangePasswordDto } from '../../dto';
import { winstonLog } from '../../config/winstonLog';

@Injectable()
export class UserService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepository: typeof UserModel,
    @Inject(USER_TEMP_REPOSITORY)
    private readonly userTempRepository: typeof UserTempModel,
    @Inject(CHAT_ACTIVITY_REPOSITORY)
    private readonly chatActivityRepository: typeof ChatActivityModel,
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customerRepository: typeof CustomerModel,
    @Inject(DATABASE_CONNECTION) private DB: Sequelize,
  ) { }

  async create(user): Promise<UserModel> {
    return await this.userRepository.create<UserModel>(user);
  }

  async findAll(): Promise<UserModel[]> {
    return await this.userRepository.findAll<UserModel>({
      attributes: { exclude: ['Password'] },
    });
  }

  async findOneById(id: string): Promise<UserModel> {
    return await this.userRepository.findOne<UserModel>({
      attributes: { exclude: ['Password'] },
      where: { id },
    });
  }

  async update(id: string, user): Promise<UserModel> {
    await this.userRepository.update<UserModel>(user, { where: { id } });
    return this.findOneById(id);
  }

  async delete(id: string): Promise<string> {
    await this.userRepository.destroy<UserModel>({ where: { id } });
    return 'user deleted';
  }

  /**
   * Changes the password for an authenticated user.
   * Validates current password, hashes new password, increments Token_Version,
   * and updates audit metadata.
   */
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<any> {
    if (!userId) {
      throw new UnauthorizedException('User ID not found in token context');
    }

    const user = await this.userRepository.findOne({
      where: {
        [Op.or]: [{ Id: userId }, { User_Id: userId }],
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (!dto.current_password) {
      throw new BadRequestException('Current password is required');
    }

    if (!dto.new_password || dto.new_password.length < 6) {
      throw new BadRequestException('New password must be at least 6 characters');
    }

    const isMatch = await bcrypt.compare(dto.current_password, user.Password);
    if (!isMatch) {
      throw new BadRequestException('Current password does not match');
    }

    if (dto.current_password === dto.new_password) {
      throw new BadRequestException('New password cannot be the same as current password');
    }

    const hashedPassword = await bcrypt.hash(dto.new_password, 10);
    const now = new Date();

    await user.update({
      Password: hashedPassword,
      Token_Version: (user.Token_Version || 1) + 1,
      Updated_At: now,
      Updated_By: user.User_Id || user.Id || 'self',
    });

    return {
      success: true,
      message: 'Password changed successfully',
    };
  }

  async findAllActivity(): Promise<UserModel[]> {
    const result = await this.userRepository.findAll({
      attributes: ['id', 'name', 'email', 'user_id', 'user_type'],
      where: {
        User_Type: {
          [Op.in]: ['agent', 'Agent', 'AGENT'],
        },
      },
      include: [
        {
          model: this.chatActivityRepository,
          as: 'chatActivities',
        },
      ],
    });
    return result;
  }

  /**
   * Returns a paginated list of agent profiles with workload statistics and latest chat activity.
   */
  async getAgentProfileList(query: AgentProfileQueryDto): Promise<any> {
    try {
      const pageNum = Math.max(1, Number(query.page) || 1);
      const limitNum = Math.max(1, Math.min(100, Number(query.limit) || 15));
      const offset = (pageNum - 1) * limitNum;

      const whereClause: any = {
        User_Type: {
          [Op.in]: ['agent', 'Agent', 'AGENT'],
        },
      };

      if (query.search && query.search.trim()) {
        const search = query.search.trim();
        const searchConditions: any[] = [
          { Name: { [Op.like]: `%${search}%` } },
          { Email: { [Op.like]: `%${search}%` } },
          { User_Id: { [Op.like]: `%${search}%` } },
          { Phone_Number: { [Op.like]: `%${search}%` } },
        ];
        if (!isNaN(Number(search))) {
          searchConditions.push({ WhatsApp_Id: Number(search) });
        }
        whereClause[Op.and] = [{ [Op.or]: searchConditions }];
      }

      // Filter by agent workload status
      if (query.status && query.status.trim() && query.status.toLowerCase() !== 'all') {
        const norm = query.status.toLowerCase().trim();
        const activeAssigned = await this.chatActivityRepository.findAll({
          attributes: ['Agent_Id'],
          where: {
            Status: ChatActivityStatus.HUMAN_ACTIVE,
            Agent_Id: { [Op.ne]: null },
          },
          raw: true,
        });
        const activeAgentIds = Array.from(
          new Set(activeAssigned.map((a: any) => a.Agent_Id).filter(Boolean)),
        );

        if (norm === 'active' || norm === 'busy') {
          whereClause['Id'] = {
            [Op.in]: activeAgentIds,
          };
        } else if (norm === 'idle' || norm === 'available') {
          whereClause['Id'] = {
            [Op.notIn]: activeAgentIds,
          };
        }
      }

      const { rows: agents, count: total } =
        await this.userRepository.findAndCountAll({
          attributes: [
            'Id',
            'User_Id',
            'Name',
            'Email',
            'User_Type',
            'Phone_Number',
            'WhatsApp_Id',
          ],
          where: whereClause,
          offset,
          limit: limitNum,
          order: [['Name', 'ASC']],
        });

      if (!agents || agents.length === 0) {
        return {
          success: true,
          data: [],
          pagination: {
            page: pageNum,
            limit: limitNum,
            total,
            totalPages: Math.ceil(total / limitNum) || 0,
          },
        };
      }

      const agentIds = agents.map((a) => a.Id);

      // Fetch chat activity stats and latest activities for these agents
      const activities = await this.chatActivityRepository.findAll({
        where: {
          Agent_Id: {
            [Op.in]: agentIds,
          },
        },
        include: [
          {
            model: this.customerRepository,
            as: 'customer',
            attributes: ['Id', 'Name', 'Phone_Number', 'WhatsApp_Id'],
            required: false,
          },
        ],
        order: [['Started_At', 'DESC']],
      });

      // Group activities by Agent_Id
      const activitiesByAgent = new Map<string, ChatActivityModel[]>();
      for (const act of activities) {
        const agId = act.Agent_Id;
        if (!activitiesByAgent.has(agId)) {
          activitiesByAgent.set(agId, []);
        }
        activitiesByAgent.get(agId).push(act);
      }

      const profileList = agents.map((agent) => {
        const agentActs = activitiesByAgent.get(agent.Id) || [];
        const totalAssignedChats = agentActs.length;
        const activeChats = agentActs.filter(
          (a) => Number(a.Status) === ChatActivityStatus.HUMAN_ACTIVE,
        ).length;
        const resolvedChats = agentActs.filter(
          (a) => Number(a.Status) === ChatActivityStatus.RESOLVED,
        ).length;

        const latestAct = agentActs[0] || null;

        return {
          id: agent.Id,
          user_id: agent.User_Id,
          name: agent.Name,
          email: agent.Email,
          phone_number: agent.Phone_Number,
          whatsapp_id: agent.WhatsApp_Id,
          user_type: agent.User_Type,
          workload_status: activeChats > 0 ? 'busy' : 'available',
          stats: {
            total_chats: totalAssignedChats,
            active_chats: activeChats,
            resolved_chats: resolvedChats,
          },
          latest_activity: latestAct
            ? {
              activity_id: latestAct.Activity_Id,
              status: latestAct.Status,
              status_label:
                Number(latestAct.Status) === ChatActivityStatus.HUMAN_ACTIVE
                  ? 'human_active'
                  : 'resolved',
              started_at: latestAct.Started_At,
              human_takeover_at: latestAct.Human_Takeover_At,
              customer: latestAct.customer
                ? {
                  id: latestAct.customer.Id,
                  name: latestAct.customer.Name,
                  phone_number: latestAct.customer.Phone_Number,
                }
                : null,
            }
            : null,
        };
      });

      return {
        success: true,
        data: profileList,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          totalPages: Math.ceil(total / limitNum) || 0,
        },
      };
    } catch (error) {
      winstonLog.error(`Error in getAgentProfileList: ${error?.message || error}`);
      throw new BadRequestException('Failed to retrieve agent profile list');
    }
  }

  /**
   * Returns a single detailed agent profile by UUID or User_Id with assigned active chats.
   */
  async getAgentProfileById(user: any): Promise<any> {
    const id = user.Id;
    console.log("🚀 ~ UserService ~ getAgentProfileById ~ user:", user)

    try {
      const agent = await this.userRepository.findOne({
        attributes: [
          'Id',
          'User_Id',
          'Name',
          'Email',
          'User_Type',
          // 'Phone_Number',
          // 'WhatsApp_Id',
        ],
        where: {
          [Op.and]: [
            {
              User_Type: {
                [Op.in]: ['agent', 'Agent', 'AGENT'],
              },
            },
            {
              [Op.or]: [{ Id: id }, { User_Id: id }, { Email: id }],
            },
          ],
        },
      });

      if (!agent) {
        throw new NotFoundException(`Agent with identifier ${id} not found`);
      }

      const activities = await this.chatActivityRepository.findAll({
        where: {
          Agent_Id: agent.Id,
        },
        include: [
          {
            model: this.customerRepository,
            as: 'customer',
            attributes: ['Id', 'Name', 'Phone_Number', 'WhatsApp_Id'],
            required: false,
          },
        ],
        order: [['Started_At', 'DESC']],
      });

      const totalChats = activities.length;
      const activeChats = activities.filter(
        (a) => Number(a.Status) === ChatActivityStatus.HUMAN_ACTIVE,
      );
      const resolvedChats = activities.filter(
        (a) => Number(a.Status) === ChatActivityStatus.RESOLVED,
      );

      return {
        success: true,
        data: {
          id: agent.Id,
          user_id: agent.User_Id,
          name: agent.Name,
          email: agent.Email,
          phone_number: agent.Phone_Number,
          whatsapp_id: agent.WhatsApp_Id,
          user_type: agent.User_Type,
          workload_status: activeChats.length > 0 ? 'busy' : 'available',
          stats: {
            total_chats: totalChats,
            active_chats: activeChats.length,
            resolved_chats: resolvedChats.length,
          },
          active_chats: activeChats.map((a) => ({
            activity_id: a.Activity_Id,
            status: a.Status,
            started_at: a.Started_At,
            human_takeover_at: a.Human_Takeover_At,
            customer: a.customer || null,
          })),
          recent_resolved_chats: resolvedChats.slice(0, 10).map((a) => ({
            activity_id: a.Activity_Id,
            status: a.Status,
            started_at: a.Started_At,
            human_takeover_at: a.Human_Takeover_At,
            customer: a.customer || null,
          })),
        },
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      winstonLog.error(`Error in getAgentProfileById: ${error?.message || error}`);
      throw new BadRequestException('Failed to retrieve agent profile');
    }
  }

  /**
   * Helper to extract user identity string (User_Id, email, or id)
   */
  private extractUserId(user: any): string {
    return (
      user?.User_Id ||
      user?.user_id ||
      user?.Email ||
      user?.email ||
      user?.Id ||
      user?.id ||
      user?.Name ||
      user?.name ||
      'unknown'
    );
  }

  /**
   * Helper to extract all possible identifiers for a user from JWT token
   */
  private getUserIdentifiers(user: any): string[] {
    const ids = new Set<string>();
    const addVal = (val: any) => {
      if (!val) return;
      const str = String(val).trim();
      if (!str) return;
      ids.add(str);
      ids.add(str.toLowerCase());
      ids.add(str.toUpperCase());
    };

    addVal(user?.User_Id);
    addVal(user?.user_id);
    addVal(user?.Email);
    addVal(user?.email);
    addVal(user?.Id);
    addVal(user?.id);
    addVal(user?.Name);
    addVal(user?.name);
    return Array.from(ids);
  }

  /**
   * Helper to determine from token if a User_Temp record was submitted by the token user
   */
  private isMyRequest(row: any, userIdentifiers: string[]): boolean {
    if (!userIdentifiers || userIdentifiers.length === 0) return false;
    const lowerUserIds = userIdentifiers.map((id) => id.toLowerCase().trim());

    const createdBy = row?.Created_By ? String(row.Created_By).toLowerCase().trim() : null;
    const updatedBy = row?.Updated_By ? String(row.Updated_By).toLowerCase().trim() : null;

    return (
      (createdBy !== null && lowerUserIds.includes(createdBy)) ||
      (updatedBy !== null && lowerUserIds.includes(updatedBy))
    );
  }

  /**
   * 1. Maker: Submit Agent CREATE Request
   * Validates input, hashes password, and stages in User_Temp with Action_Type = 'CREATE'.
   */
  async submitAgentCreate(dto: CreateAgentDto, user: any): Promise<any> {
    try {
      const email = dto.email.trim().toLowerCase();
      const userId = dto.user_id ? dto.user_id.trim() : null;

      // // Check if active agent exists in Users
      // const existingUserWhere: any[] = [{ Email: email }];
      // if (userId) {
      //   existingUserWhere.push({ User_Id: userId });
      // }

      // const existingUser = await this.userRepository.findOne({
      //   where: { [Op.or]: existingUserWhere },
      // });

      // if (existingUser) {
      //   throw new BadRequestException(
      //     'An agent with this email or User_Id already exists in active users',
      //   );
      // }

      // // Check if a pending request with the same email or user_id exists in User_Temp
      // const existingPending = await this.userTempRepository.findOne({
      //   where: {
      //     Status: MakerCheckerStatus.PENDING,
      //     Action_Type: MakerCheckerAction.CREATE,
      //     [Op.or]: existingUserWhere,
      //   },
      // });

      // if (existingPending) {
      //   throw new BadRequestException(
      //     'A pending creation request for this email or User_Id already exists in the maker-checker queue',
      //   );
      // }

      const prefix = `NEC-AGENT-`;
      const lastUser = await this.userRepository.findOne({
        where: {
          User_Id: {
            [Op.like]: `${prefix}%`,
          },
        },
        order: [['User_Id', 'DESC']],
      });

      let nextNumber = 1;
      if (lastUser?.User_Id) {
        const match = lastUser.User_Id.match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)`));
        if (match && match[1]) {
          nextNumber = parseInt(match[1], 10) + 1;
        }
      }
      const generatedUserId = `${prefix}${String(nextNumber).padStart(3, '0')}`;


      const hashedPassword = await bcrypt.hash(dto.password, 10);
      const makerId = this.extractUserId(user);
      const now = new Date();

      const temp = await this.userTempRepository.create({
        Action_Type: MakerCheckerAction.CREATE,
        Status: MakerCheckerStatus.PENDING,
        Name: dto.name.trim(),
        Email: email,
        Password: hashedPassword,
        User_Type: 'agent',
        Phone_Number: dto.phone_number?.trim() || null,
        WhatsApp_Id: dto.whatsapp_id || null,
        User_Id: generatedUserId,
        Created_By: makerId,
        Created_At: now,
      });

      return {
        success: true,
        message: 'Agent creation request submitted to maker-checker queue',
        data: {
          temp_id: temp.Id,
          action: temp.Action_Type,
          status: temp.Status,
          agent: {
            name: temp.Name,
            email: temp.Email,
            user_id: temp.User_Id,
            phone_number: temp.Phone_Number,
            whatsapp_id: temp.WhatsApp_Id,
          },
          created_by: temp.Created_By,
          created_at: temp.Created_At,
        },
      };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      winstonLog.error(`Error in submitAgentCreate: ${error?.message || error}`);
      throw new BadRequestException('Failed to submit agent creation request');
    }
  }

  /**
   * 2. Maker: Submit Agent UPDATE Request
   * Validates target agent exists, hashes new password if provided, and stages in User_Temp with Action_Type = 'UPDATE'.
   */
  async submitAgentUpdate(
    targetId: string,
    dto: UpdateAgentDto,
    maker: any,
  ): Promise<any> {
    try {
      const targetAgent = await this.userRepository.findOne({
        where: {
          Id: targetId,
          User_Type: { [Op.in]: ['agent', 'Agent', 'AGENT'] },
        },
      });

      if (!targetAgent) {
        throw new NotFoundException(`Agent with identifier ${targetId} not found`);
      }

      const makerId = this.extractUserId(maker);
      const now = new Date();

      let hashedPassword = targetAgent.Password;


      const email = dto.email ? dto.email.trim().toLowerCase() : targetAgent.Email;
      const name = dto.name ? dto.name.trim() : targetAgent.Name;


      const temp = await this.userTempRepository.create({
        Target_User_Id: targetAgent.Id,
        Action_Type: MakerCheckerAction.UPDATE,
        Status: MakerCheckerStatus.PENDING,
        Name: name,
        Email: email,
        Password: hashedPassword,
        User_Type: 'agent',
        Created_By: makerId,
        Created_At: now,
        Updated_By: makerId,
        Updated_At: now,
      });

      return {
        success: true,
        message: 'Agent update request submitted to maker-checker queue',
        data: {
          temp_id: temp.Id,
          target_agent_id: targetAgent.Id,
          action: temp.Action_Type,
          status: temp.Status,
          updated_by: temp.Updated_By,
          updated_at: temp.Updated_At,
        },
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      winstonLog.error(`Error in submitAgentUpdate: ${error?.message || error}`);
      throw new BadRequestException('Failed to submit agent update request');
    }
  }

  /**
   * 3. Maker: Submit Agent DELETE Request
   * Validates target agent exists and stages in User_Temp with Action_Type = 'DELETE'.
   */
  async submitAgentDelete(
    targetId: string,
    maker: any,
    actionDto?: MakerCheckerActionDto,
  ): Promise<any> {
    try {
      const targetAgent = await this.userRepository.findOne({
        where: {
          Id: targetId,
          User_Type: { [Op.in]: ['agent', 'Agent', 'AGENT'] },
        },
      });

      if (!targetAgent) {
        throw new NotFoundException(`Agent with identifier ${targetId} not found`);
      }

      const makerId = this.extractUserId(maker);
      const now = new Date();

      const temp = await this.userTempRepository.create({
        Target_User_Id: targetAgent.Id,
        Action_Type: MakerCheckerAction.DELETE,
        Status: MakerCheckerStatus.PENDING,
        Name: targetAgent.Name,
        Email: targetAgent.Email,
        User_Type: targetAgent.User_Type,
        Phone_Number: targetAgent.Phone_Number,
        WhatsApp_Id: targetAgent.WhatsApp_Id,
        User_Id: targetAgent.User_Id,
        Remarks: actionDto?.remarks || null,
        Created_By: makerId,
        Created_At: now,
      });

      return {
        success: true,
        message: 'Agent deletion request submitted to maker-checker queue',
        data: {
          temp_id: temp.Id,
          target_agent_id: targetAgent.Id,
          action: temp.Action_Type,
          status: temp.Status,
          created_by: temp.Created_By,
          created_at: temp.Created_At,
          remarks: temp.Remarks,
        },
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      winstonLog.error(`Error in submitAgentDelete: ${error?.message || error}`);
      throw new BadRequestException('Failed to submit agent deletion request');
    }
  }

  /**
   * 4a. Maker: List Pending Requests Submitted by Current User ("My Pending")
   */
  async getMyPendingMakerCheckerList(
    user: any,
    query?: PendingMakerCheckerQueryDto,
  ): Promise<any> {
    try {
      const userIdentifiers = this.getUserIdentifiers(user);
      if (!userIdentifiers.length) {
        throw new UnauthorizedException('User identity not found in request context');
      }

      const page = Math.max(1, Number(query?.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(query?.limit) || 15));
      const offset = (page - 1) * limit;

      const whereClause: any = {
        Status: MakerCheckerStatus.PENDING,
        [Op.or]: [
          { Created_By: { [Op.in]: userIdentifiers } },
          { Updated_By: { [Op.in]: userIdentifiers } },
        ],
      };

      if (query?.action && query.action.toUpperCase() !== 'ALL') {
        whereClause.Action_Type = query.action.toUpperCase().trim();
      }

      const { count, rows } = await this.userTempRepository.findAndCountAll({
        where: whereClause,
        order: [['Created_At', 'DESC']],
        limit,
        offset,
        attributes: { exclude: ['Password'] },
      });

      const annotatedRows = rows.map((row) => {
        const plain = (row as any).get ? (row as any).get({ plain: true }) : row;
        return {
          ...plain,
          is_my_request: true,
          ownership: 'my',
          can_approve: false,
        };
      });

      return {
        success: true,
        data: annotatedRows,
        pagination: {
          page,
          limit,
          total: count,
          totalPages: Math.ceil(count / limit),
        },
      };
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      winstonLog.error(
        `Error in getMyPendingMakerCheckerList: ${error?.message || error}`,
      );
      throw new BadRequestException('Failed to retrieve my pending requests');
    }
  }

  /**
   * 4b. Checker: List Pending Requests Submitted by Others ("Others Pending")
   */
  async getOthersPendingMakerCheckerList(
    user: any,
    query?: PendingMakerCheckerQueryDto,
  ): Promise<any> {
    try {
      const userIdentifiers = this.getUserIdentifiers(user);
      if (!userIdentifiers.length) {
        throw new UnauthorizedException('User identity not found in request context');
      }

      const page = Math.max(1, Number(query?.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(query?.limit) || 15));
      const offset = (page - 1) * limit;

      const whereClause: any = {
        Status: MakerCheckerStatus.PENDING,
        [Op.and]: [
          {
            [Op.or]: [
              { Created_By: { [Op.notIn]: userIdentifiers } },
              { Created_By: null },
            ],
          },
          {
            [Op.or]: [
              { Updated_By: { [Op.notIn]: userIdentifiers } },
              { Updated_By: null },
            ],
          },
        ],
      };

      if (query?.action && query.action.toUpperCase() !== 'ALL') {
        whereClause.Action_Type = query.action.toUpperCase().trim();
      }

      const { count, rows } = await this.userTempRepository.findAndCountAll({
        where: whereClause,
        order: [['Created_At', 'DESC']],
        limit,
        offset,
        attributes: { exclude: ['Password'] },
      });

      const annotatedRows = rows.map((row) => {
        const plain = (row as any).get ? (row as any).get({ plain: true }) : row;
        return {
          ...plain,
          is_my_request: false,
          ownership: 'other',
          can_approve: true,
        };
      });

      return {
        success: true,
        data: annotatedRows,
        pagination: {
          page,
          limit,
          total: count,
          totalPages: Math.ceil(count / limit),
        },
      };
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      winstonLog.error(
        `Error in getOthersPendingMakerCheckerList: ${error?.message || error}`,
      );
      throw new BadRequestException('Failed to retrieve others pending requests');
    }
  }

  /**
   * 4. List Pending Maker-Checker Requests
   * Uses token to determine whether each request is "my" request or "other's" request.
   */
  async getPendingMakerCheckerList(
    query?: PendingMakerCheckerQueryDto,
    user?: any,
  ): Promise<any> {
    try {
      const userIdentifiers = user ? this.getUserIdentifiers(user) : [];
      const page = Math.max(1, Number(query?.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(query?.limit) || 15));
      const offset = (page - 1) * limit;

      const whereClause: any = {
        Status: MakerCheckerStatus.PENDING,
      };

      if (query?.action && query.action.toUpperCase() !== 'ALL') {
        whereClause.Action_Type = query.action.toUpperCase().trim();
      }

      const { count, rows } = await this.userTempRepository.findAndCountAll({
        where: whereClause,
        order: [['Created_At', 'DESC']],
        limit,
        offset,
        attributes: { exclude: ['Password'] },
      });

      const annotatedRows = rows.map((row) => {
        const plain = (row as any).get ? (row as any).get({ plain: true }) : row;
        const isMy = this.isMyRequest(plain, userIdentifiers);
        return {
          ...plain,
          is_my_request: isMy,
          ownership: isMy ? 'my' : 'other',
          can_approve: !isMy,
        };
      });

      const myPending = annotatedRows.filter((r) => r.is_my_request);
      const othersPending = annotatedRows.filter((r) => !r.is_my_request);

      return {
        success: true,
        data: annotatedRows,
        my_pending: myPending,
        others_pending: othersPending,
        counts: {
          total: count,
          my_pending: myPending.length,
          others_pending: othersPending.length,
        },
        pagination: {
          page,
          limit,
          total: count,
          totalPages: Math.ceil(count / limit),
        },
      };
    } catch (error) {
      winstonLog.error(
        `Error in getPendingMakerCheckerList: ${error?.message || error}`,
      );
      throw new BadRequestException('Failed to retrieve pending maker-checker queue');
    }
  }

  /**
   * 5. Checker: Approve Request
   * Enforces maker !== checker, applies change to Users table, and marks User_Temp as APPROVED.
   */
  async approveAgentRequest(tempId: string, checker: any): Promise<any> {
    try {
      const temp = await this.userTempRepository.findOne({
        where: { Id: tempId },
      });

      if (!temp) {
        throw new NotFoundException(
          `Pending maker-checker request with ID ${tempId} not found`,
        );
      }

      if (temp.Status !== MakerCheckerStatus.PENDING) {
        throw new BadRequestException(
          `Request has already been processed with status: ${temp.Status}`,
        );
      }

      const checkerId = this.extractUserId(checker);
      const checkerIds = this.getUserIdentifiers(checker);
      const makerId = temp.Created_By || temp.Updated_By;

      // Enforce maker-checker principle: checker must be distinct from maker
      if (
        makerId &&
        (checkerIds.some(
          (cid) => cid.toLowerCase() === makerId.toString().toLowerCase(),
        ) ||
          checkerId.toLowerCase() === makerId.toString().toLowerCase())
      ) {
        throw new BadRequestException(
          'Maker cannot approve their own request. A different checker must approve.',
        );
      }

      const now = new Date();
      let affectedUser: any = null;

      if (temp.Action_Type === MakerCheckerAction.CREATE) {
        affectedUser = await this.userRepository.create({
          Name: temp.Name,
          Email: temp.Email,
          Password: temp.Password,
          User_Type: 'agent',
          Phone_Number: temp.Phone_Number,
          WhatsApp_Id: temp.WhatsApp_Id,
          User_Id: temp.User_Id || `AGENT_${Date.now()}`,
          Created_By: temp.Created_By,
          Created_At: temp.Created_At || now,
          Approved_By: checkerId,
          Approved_At: now,
        });
      } else if (temp.Action_Type === MakerCheckerAction.UPDATE) {
        await this.userRepository.update(
          {
            Name: temp.Name,
            Email: temp.Email,
            Password: temp.Password,
            Phone_Number: temp.Phone_Number,
            WhatsApp_Id: temp.WhatsApp_Id,
            User_Id: temp.User_Id,
            Updated_By: temp.Updated_By || temp.Created_By,
            Updated_At: temp.Updated_At || now,
            Approved_By: checkerId,
            Approved_At: now,
          },
          { where: { Id: temp.Target_User_Id } },
        );

        affectedUser = await this.userRepository.findOne({
          where: { Id: temp.Target_User_Id },
          attributes: { exclude: ['Password'] },
        });
      } else if (temp.Action_Type === MakerCheckerAction.DELETE) {
        await this.userRepository.destroy({
          where: { Id: temp.Target_User_Id },
        });
      }

      // Update User_Temp record status and approval metadata
      await temp.update({
        Status: MakerCheckerStatus.APPROVED,
        Approved_By: checkerId,
        Approved_At: now,
      });

      return {
        success: true,
        message: `Agent ${temp.Action_Type.toLowerCase()} request successfully approved and applied`,
        data: {
          temp_id: temp.Id,
          action: temp.Action_Type,
          status: MakerCheckerStatus.APPROVED,
          approved_by: checkerId,
          approved_at: now,
          user: affectedUser,
        },
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      winstonLog.error(`Error in approveAgentRequest: ${error?.message || error}`);
      throw new BadRequestException('Failed to approve maker-checker request');
    }
  }

  /**
   * 6. Checker: Reject Request
   * Marks User_Temp as REJECTED with optional remarks. No changes applied to Users table.
   */
  async rejectAgentRequest(
    tempId: string,
    checker: any,
    actionDto?: MakerCheckerActionDto,
  ): Promise<any> {
    try {
      const temp = await this.userTempRepository.findOne({
        where: { Id: tempId },
      });

      if (!temp) {
        throw new NotFoundException(
          `Pending maker-checker request with ID ${tempId} not found`,
        );
      }

      if (temp.Status !== MakerCheckerStatus.PENDING) {
        throw new BadRequestException(
          `Request has already been processed with status: ${temp.Status}`,
        );
      }

      const checkerId = this.extractUserId(checker);
      const now = new Date();

      await temp.update({
        Status: MakerCheckerStatus.REJECTED,
        Approved_By: checkerId,
        Approved_At: now,
        Remarks: actionDto?.remarks || temp.Remarks || 'Rejected by checker',
      });

      return {
        success: true,
        message: `Agent ${temp.Action_Type.toLowerCase()} request rejected`,
        data: {
          temp_id: temp.Id,
          action: temp.Action_Type,
          status: MakerCheckerStatus.REJECTED,
          rejected_by: checkerId,
          rejected_at: now,
          remarks: temp.Remarks,
        },
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      winstonLog.error(`Error in rejectAgentRequest: ${error?.message || error}`);
      throw new BadRequestException('Failed to reject maker-checker request');
    }
  }
}
