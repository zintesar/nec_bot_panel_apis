import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Query,
  Param,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { UserService } from './user.service';
import {
  AgentProfileQueryDto,
  CreateAgentDto,
  UpdateAgentDto,
  MakerCheckerActionDto,
  PendingMakerCheckerQueryDto,
} from '../../dto/agent.dto';
import { JwtAdminAuthGuard, JwtAuthGuard } from '../../middleware/guards';
import {
  ApiGetAgentProfileListDoc,
  ApiGetAgentProfileByIdDoc,
  ApiCreateAgentDoc,
  ApiUpdateAgentDoc,
  ApiDeleteAgentDoc,
  ApiPendingMakerCheckerDoc,
  ApiMyPendingMakerCheckerDoc,
  ApiOthersPendingMakerCheckerDoc,
  ApiApproveAgentDoc,
  ApiRejectAgentDoc,
} from './agent.swagger';

@ApiTags('Agent')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('agent')
export class AgentController {
  constructor(private readonly userService: UserService) {}

  /**
   * GET /nbapi/agent/v1/profile-list
   * Retrieves paginated agent profile list with workload stats and latest chat activity.
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiGetAgentProfileListDoc()
  @Get('v1/profile-list')
  async getAgentProfileList(@Query() query: AgentProfileQueryDto) {
    return await this.userService.getAgentProfileList(query);
  }

  /**
   * GET /nbapi/agent/v1/profile
   * Retrieves authenticated agent profile with active and recent chats from JWT token.
   */
  @ApiGetAgentProfileByIdDoc()
  @Get('v1/profile')
  async getAgentProfileById(@Request() req: any) {
    return await this.userService.getAgentProfileById(req.user);
  }

  /**
   * POST /nbapi/agent/v1/create
   * Maker: Submit request to create a new agent (staged in User_Temp).
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiCreateAgentDoc()
  @Post('v1/create')
  async createAgent(
    @Body() createDto: CreateAgentDto,
    @Request() req: any,
  ) {
    return await this.userService.submitAgentCreate(createDto, req.user);
  }

  /**
   * PUT /nbapi/agent/v1/update/:id
   * Maker: Submit request to update an existing agent (staged in User_Temp).
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiUpdateAgentDoc()
  @Put('v1/update/:id')
  async updateAgent(
    @Param('id') id: string,
    @Body() updateDto: UpdateAgentDto,
    @Request() req: any,
  ) {
    return await this.userService.submitAgentUpdate(id, updateDto, req.user);
  }

  /**
   * DELETE /nbapi/agent/v1/delete/:id
   * Maker: Submit request to delete an existing agent (staged in User_Temp).
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiDeleteAgentDoc()
  @Delete('v1/delete/:id')
  async deleteAgent(
    @Param('id') id: string,
    @Body() actionDto: MakerCheckerActionDto,
    @Request() req: any,
  ) {
    return await this.userService.submitAgentDelete(id, req.user, actionDto);
  }

  /**
   * GET /nbapi/agent/v1/my-pending-list
   * Maker: List pending maker-checker agent requests created by the logged-in user.
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiMyPendingMakerCheckerDoc()
  @Get('v1/my-pending-list')
  async getMyPendingMakerCheckerList(
    @Query() query: PendingMakerCheckerQueryDto,
    @Request() req: any,
  ) {
    return await this.userService.getMyPendingMakerCheckerList(req.user, query);
  }

  /**
   * GET /nbapi/agent/v1/others-pending-list
   * Checker: List pending maker-checker agent requests created by others awaiting approval.
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiOthersPendingMakerCheckerDoc()
  @Get('v1/others-pending-list')
  async getOthersPendingMakerCheckerList(
    @Query() query: PendingMakerCheckerQueryDto,
    @Request() req: any,
  ) {
    return await this.userService.getOthersPendingMakerCheckerList(req.user, query);
  }

  /**
   * GET /nbapi/agent/v1/pending-list
   * Checker / Queue: List pending maker-checker agent requests from User_Temp.
   * Supports ?scope=my | ?scope=others | ?scope=all (default: all)
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiPendingMakerCheckerDoc()
  @Get('v1/pending-list')
  async getPendingMakerCheckerList(
    @Query() query: PendingMakerCheckerQueryDto,
    @Request() req: any,
  ) {
    return await this.userService.getPendingMakerCheckerList(query, req?.user);
  }

  /**
   * POST /nbapi/agent/v1/approve/:tempId
   * Checker: Approve request, apply changes to Users table, and update audit metadata.
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiApproveAgentDoc()
  @Post('v1/approve/:tempId')
  async approveAgent(
    @Param('tempId') tempId: string,
    @Request() req: any,
  ) {
    return await this.userService.approveAgentRequest(tempId, req.user);
  }

  /**
   * POST /nbapi/agent/v1/reject/:tempId
   * Checker: Reject request without modifying active Users table.
   */
  @UseGuards(JwtAdminAuthGuard)
  @ApiRejectAgentDoc()
  @Post('v1/reject/:tempId')
  async rejectAgent(
    @Param('tempId') tempId: string,
    @Body() actionDto: MakerCheckerActionDto,
    @Request() req: any,
  ) {
    return await this.userService.rejectAgentRequest(tempId, req.user, actionDto);
  }
}
