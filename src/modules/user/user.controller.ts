import {
  Controller,
  Post,
  Body,
  Get,
  Put,
  Delete,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { UserService } from './user.service';
import { UserDto, ChangePasswordDto } from '../../dto';
import { AgentProfileQueryDto } from '../../dto/agent.dto';
import { JwtAuthGuard } from '../../middleware/guards';
import {
  ApiUserCreateDoc,
  ApiUserEditDoc,
  ApiUserDeleteDoc,
  ApiUserListDoc,
  ApiUserAgentProfileListDoc,
  ApiUserAgentProfileByIdDoc,
  ApiUserActivityDoc,
  ApiUserFindByIdDoc,
  ApiUserChangePasswordDoc,
} from './user.swagger';

@ApiTags('User')
@Controller('user')
export class UserController {
  constructor(private userService: UserService) { }

  /**
   * POST /nbapi/user/v1
   * Creates a new user profile.
   */
  @ApiUserCreateDoc()
  @Post('v1')
  async userCreate(@Body() reqbody: UserDto) {
    return await this.userService.create(reqbody);
  }

  /**
   * PUT /nbapi/user/v1/:id
   * Updates user profile by ID.
   */
  @ApiUserEditDoc()
  @Put('v1/:id')
  async userEdit(@Param('id') id: string, @Body() reqbody: UserDto) {
    return await this.userService.update(id, reqbody);
  }

  /**
   * DELETE /nbapi/user/v1/:id
   * Deletes user by ID.
   */
  @ApiUserDeleteDoc()
  @Delete('v1/:id')
  async userDelete(@Param('id') id: string) {
    return await this.userService.delete(id);
  }

  /**
   * GET /nbapi/user/v1
   * Retrieves all users.
   */
  @ApiUserListDoc()
  @Get('v1')
  async userList() {
    return await this.userService.findAll();
  }

  /**
   * GET /nbapi/user/v1/agent/profile-list
   * Retrieves paginated agent profile list with workload stats.
   */
  @ApiUserAgentProfileListDoc()
  @UseGuards(JwtAuthGuard)
  @Get('v1/agent/profile-list')
  async agentProfileList(@Query() query: AgentProfileQueryDto) {
    return await this.userService.getAgentProfileList(query);
  }

  /**
   * GET /nbapi/user/v1/agent/profile/:id
   * Retrieves single agent profile with active and recent chats.
   */
  @ApiUserAgentProfileByIdDoc()
  @UseGuards(JwtAuthGuard)
  @Get('v1/agent/profile/:id')
  async agentProfileById(@Param('id') id: string) {
    return await this.userService.getAgentProfileById(id);
  }

  /**
   * GET /nbapi/user/v1/activity
   * Retrieves all agents with their chat activities.
   */
  @ApiUserActivityDoc()
  @Get('v1/activity')
  async userActivity() {
    return await this.userService.findAllActivity();
  }

  /**
   * GET /nbapi/user/v1/:id
   * Retrieves single user by UUID.
   */
  @ApiUserFindByIdDoc()
  @Get('v1/:id')
  async userFindById(@Param('id') id: string) {
    return await this.userService.findOneById(id);
  }

  /**
   * PUT /nbapi/user/v1/change-password
   * Changes password for the authenticated user.
   * User ID is automatically extracted from JWT token (req.user).
   */
  @ApiUserChangePasswordDoc()
  @UseGuards(JwtAuthGuard)
  @Put('v1/change-password')
  async changePassword(
    @Request() req: any,
    @Body() dto: ChangePasswordDto,
  ) {
    const userId =
      req.user?.id || req.user?.Id || req.user?.user_id || req.user?.User_Id;
    return await this.userService.changePassword(userId, dto);
  }
}
