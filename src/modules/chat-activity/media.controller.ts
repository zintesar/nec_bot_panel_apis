import {
  Controller,
  Get,
  Headers,
  Optional,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { skipModule } from '../../middleware/guards';
import { AuthService } from '../auth/auth.service';
import { ChatActivityService } from './chat-activity.service';
import { ApiGetMediaDoc } from './chat-activity.swagger';
import { verifyBearerOrQueryToken } from './token.util';

@ApiTags('Media')
@Controller('media')
export class MediaController {
  constructor(
    private readonly chatActivityService: ChatActivityService,
    @Optional() private readonly jwtService?: JwtService,
    @Optional() private readonly authService?: AuthService,
  ) {}

  /**
   * GET /nbapi/media/:activityId/:fileName
   * Streams an inbound WhatsApp image or audio file after verifying JWT and chat-level RBAC.
   */
  @ApiGetMediaDoc()
  @UseGuards(skipModule)
  @Get(':activityId/:fileName')
  async getMediaFile(
    @Param('activityId') activityId: string,
    @Param('fileName') fileName: string,
    @Query('token') queryToken: string,
    @Headers('authorization') authHeader: string,
    @Res() res: Response,
  ): Promise<void> {
    const user = await verifyBearerOrQueryToken(
      this.jwtService,
      this.authService,
      authHeader,
      queryToken,
    );
    const { filePath, stream, contentLength, mimeType } =
      await this.chatActivityService.getMediaFilePath(
        activityId,
        fileName,
        user,
      );

    if (mimeType) {
      res.setHeader('Content-Type', mimeType);
    }
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    if (stream) {
      if (typeof contentLength === 'number') {
        res.setHeader('Content-Length', contentLength);
      }
      stream.pipe(res);
      return;
    }

    res.sendFile(filePath!);
  }
}
