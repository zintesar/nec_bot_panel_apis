import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as https from 'https';
import axios from 'axios';
import { Op } from 'sequelize';
import {
  CHAT_ACTIVITY_REPOSITORY,
  CHAT_REPOSITORY,
  CUSTOMER_REPOSITORY,
  USER_REPOSITORY,
} from '@config/constants';
import {
  ChatActivityModel,
  ChatActivityStatus,
  ChatModel,
  CustomerModel,
  UserModel,
} from '@models/index';
import { winstonLog } from '@config/winstonLog';
import { SendWhatsAppTextMessageDto } from '../../dto';
import { EmailSendService } from '../email-send/email-send.service';
import { WebPushService } from '../web-push/web-push.service';
import { ChatStreamService } from '../chat-stream/chat-stream.service';
import { ChatSessionService } from '../chat-session/chat-session.service';
import { R2StorageService } from '../storage/r2-storage.service';

@Injectable()
export class WhatsAppService {
  constructor(
    @Inject(CHAT_ACTIVITY_REPOSITORY)
    private readonly chatActivityRepository: typeof ChatActivityModel,
    @Inject(CHAT_REPOSITORY)
    private readonly chatRepository: typeof ChatModel,
    @Inject(USER_REPOSITORY)
    private readonly userRepository: typeof UserModel,
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customerRepository: typeof CustomerModel,
    private readonly emailSendService: EmailSendService,
    private readonly webPushService: WebPushService,
    private readonly chatStreamService: ChatStreamService,
    private readonly chatSessionService: ChatSessionService,
    @Optional() private readonly r2StorageService?: R2StorageService,
  ) {
    if (axios?.defaults && !axios.defaults.httpsAgent) {
      axios.defaults.httpsAgent = new https.Agent({ keepAlive: true });
    }
  }

  /**
   * Escalates a chat activity to human agents:
   * 1. Updates status to HUMAN_ACTIVE (3) and sets Human_Takeover_At.
   * 2. Invalidates the cached Redis session.
   * 3. Emails all active agents and dispatches browser Web Push notifications.
   */
  async escalateToHumanAgents(params: {
    chatActivity: ChatActivityModel | any;
    customerName?: string;
    customerPhone: string;
    activityId: string;
    customerMessage: string;
    alertReason?: string;
  }): Promise<void> {
    const {
      chatActivity,
      customerName,
      customerPhone,
      activityId,
      customerMessage,
      alertReason,
    } = params;

    const takeoverAt = new Date();
    chatActivity.Status = ChatActivityStatus.HUMAN_ACTIVE;
    chatActivity.Human_Takeover_At = takeoverAt;
    if (typeof chatActivity.save === 'function') {
      await chatActivity.save();
    } else {
      await this.chatActivityRepository.update(
        { Status: ChatActivityStatus.HUMAN_ACTIVE, Human_Takeover_At: takeoverAt },
        { where: { Activity_Id: activityId } },
      );
    }
    await this.chatSessionService.invalidateSessionCacheByActivityId(activityId);

    try {
      const agents = await this.userRepository.findAll({
        where: {
          User_Type: { [Op.in]: ['agent', 'Agent', 'AGENT'] },
          Email: { [Op.ne]: null },
        },
        attributes: ['Id', 'Name', 'Email'],
      });

      const agentEmails = agents
        .map((a) => a.Email?.trim())
        .filter((email): email is string => Boolean(email && email.length > 0));

      const agentIds = agents
        .map((a) => a.Id)
        .filter((id): id is string => Boolean(id));

      if (agentEmails.length > 0) {
        const fullMessage = alertReason
          ? `${customerMessage}\n\n[Alert: ${alertReason}]`
          : customerMessage;

        await this.emailSendService.sendAgentHandoffAlert({
          recipients: agentEmails,
          customer: { name: customerName, phone: customerPhone },
          activityId,
          customerMessage: fullMessage,
          requestedAt: new Date(),
        });
      } else {
        winstonLog.warn(
          `No agents with valid email addresses found to receive handoff alert for activity [${activityId}]`,
        );
      }

      try {
        const customerDisplayName = customerName || customerPhone;
        const truncatedBody = customerMessage
          ? customerMessage.length > 120
            ? `${customerMessage.substring(0, 117)}...`
            : customerMessage
          : 'A customer requires human agent assistance.';

        await this.webPushService.sendPushNotificationToAgents(
          agentIds.length > 0 ? agentIds : null,
          {
            title: `🚨 Human Support Requested: ${customerDisplayName}`,
            body: truncatedBody,
            tag: `handoff-${activityId}`,
            data: {
              url: `/chat/${activityId}`,
              activityId,
              customerName: customerDisplayName,
              customerPhone,
            },
          },
        );
      } catch (pushErr: any) {
        winstonLog.error(
          `Failed to send Web Push notification for activity [${activityId}]: ${pushErr?.message || pushErr}`,
        );
      }
    } catch (err: any) {
      winstonLog.error(
        `Failed to send agent handoff alert email for activity [${activityId}]: ${err?.message || err}`,
      );
    }
  }

  /**
   * Sends an outbound WhatsApp text message via Meta Cloud API,
   * enforces RBAC, persists the message to Chats, and emits an SSE event.
   */
  async sendWhatsAppTextMessage(
    dto: SendWhatsAppTextMessageDto,
    currentUser?: any,
  ): Promise<any> {
    const targetNumber = String(dto?.whatsapp_number || '').trim();
    const textBody = String(dto?.text || '').trim();
    const userRole = (
      currentUser?.User_Type ||
      currentUser?.user_type ||
      ''
    ).toLowerCase();
    const currentUserId =
      currentUser?.id || currentUser?.Id || currentUser?.user_id;

    // 1. Validate chat activity existence and enforce access control (RBAC)
    const chatActivity =
      currentUser?.resolvedChatActivity ||
      (await this.chatActivityRepository.findOne({
        where: { Activity_Id: dto.chat_activity_id },
      }));

    if (!chatActivity) {
      throw new BadRequestException('Chat activity not found');
    }

    if (userRole === 'agent') {
      const isAssignedToAgent = chatActivity.Agent_Id === currentUserId;
      const isStatusAgentActive = Number(chatActivity.Status) === 3;

      if (!isAssignedToAgent || !isStatusAgentActive) {
        throw new ForbiddenException(
          'Access denied: You are not assigned to this chat or the chat is not active',
        );
      }
    }

    // 2. Validate required parameters
    if (!targetNumber) {
      throw new BadRequestException('Recipient whatsapp_number is required');
    }
    if (!textBody) {
      throw new BadRequestException('Message text body is required');
    }

    // 3. Resolve recipient profile (reuse cached/pre-resolved customer when provided)
    const cleanNumber = targetNumber.replace(/\D/g, '');
    const waIdNum = parseInt(cleanNumber, 10);

    let recipient: any = currentUser?.resolvedRecipient || null;

    if (!recipient) {
      const whereConditions: any[] = [{ Phone_Number: targetNumber }];
      if (cleanNumber && cleanNumber !== targetNumber) {
        whereConditions.push({ Phone_Number: cleanNumber });
        whereConditions.push({ Phone_Number: `+${cleanNumber}` });
      }
      if (!isNaN(waIdNum) && waIdNum > 0) {
        whereConditions.push({ WhatsApp_Id: waIdNum });
      }

      recipient = await this.userRepository.findOne({
        where: { [Op.or]: whereConditions },
      });

      if (!recipient && this.customerRepository) {
        recipient = await this.customerRepository.findOne({
          where: { [Op.or]: whereConditions },
        });
      }
    }

    if (!recipient) {
      winstonLog.warn(
        `User with WhatsApp number '${targetNumber}' not found in user table`,
      );
      throw new NotFoundException(
        `User with WhatsApp number '${targetNumber}' not found in user table`,
      );
    }

    // 4. Extract valid WhatsApp recipient ID
    const whatsAppId = recipient.WhatsApp_Id
      ? String(recipient.WhatsApp_Id)
      : cleanNumber;
    if (!whatsAppId) {
      throw new BadRequestException(
        `No valid WhatsApp ID found for user '${recipient.Name || recipient.Id}'`,
      );
    }

    // 5. Prepare Meta WhatsApp Cloud API credentials
    const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    const accessToken = this.getSanitizedAccessToken();
    const apiVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();

    if (!phoneNumberId) {
      throw new BadRequestException(
        'WHATSAPP_PHONE_NUMBER_ID is not configured in environment variables',
      );
    }

    const url =
      process.env.WHATSAPP_API_URL ||
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

    // 6. Dispatch message to Meta WhatsApp Cloud API
    let metaResponse: any;
    if (accessToken) {
      const requestBody = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: whatsAppId,
        type: 'text',
        text: { preview_url: false, body: textBody },
      };

      winstonLog.info(
        `Sending WhatsApp text message to ${whatsAppId} (user: ${recipient.Id}) via ${url}`,
      );

      try {
        const apiRes = await axios.post(url, requestBody, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
        });
        metaResponse = apiRes.data;
      } catch (error: any) {
        const errorDetails = error.response?.data || error.message;
        winstonLog.error(
          `Error sending WhatsApp message: ${JSON.stringify(errorDetails)}`,
        );
        const errorMessage =
          error.response?.data?.error?.message ||
          error.message ||
          'Failed to send WhatsApp message via Meta API';
        throw new BadRequestException(errorMessage);
      }
    }

    const sentMessageId = metaResponse?.messages?.[0]?.id || randomUUID();

    // 7. Persist outbound message in Chats table and notify SSE subscribers
    if (!currentUser?.skipSaveChat) {
      try {
        let activityRecord: any = null;
        if (dto?.chat_activity_id) {
          activityRecord = await this.chatActivityRepository.findOne({
            where: { Activity_Id: dto.chat_activity_id },
          });
        }
        if (!activityRecord && recipient?.Id) {
          activityRecord = await this.chatActivityRepository.findOne({
            where: { Customer_Id: recipient.Id },
            order: [['Started_At', 'DESC']],
          });
        }

        const fallbackActivityId = randomUUID();
        if (!activityRecord) {
          activityRecord = await this.chatActivityRepository.create({
            Activity_Id: dto?.chat_activity_id || fallbackActivityId,
            Customer_Id: recipient.Id,
            Status: 0,
            Started_At: new Date(),
            Human_Takeover_At: null,
          });
        }

        const chatEntry = {
          Id: randomUUID(),
          Activity_Id: activityRecord.Activity_Id || fallbackActivityId,
          From: phoneNumberId,
          To: whatsAppId,
          Timestamp: new Date(),
          Type: 'text',
          Content: textBody,
          Message_Id: sentMessageId,
          User_type: userRole,
          Is_Read: true,
          Read_At: new Date(),
          Delivery_Status: 'sent',
        };

        const savedChat = await this.chatRepository.create(chatEntry);
        this.chatStreamService.emitChatEvent(
          chatEntry.Activity_Id,
          'new_message',
          savedChat,
        );
        winstonLog.info(
          `Saved sent WhatsApp message entry [${sentMessageId}] to Chats table`,
        );
      } catch (dbErr: any) {
        winstonLog.error(
          `Failed to save sent WhatsApp message to Chats table: ${dbErr?.message || dbErr}`,
        );
      }
    }

    return {
      success: true,
      message: 'WhatsApp text message sent successfully',
      data: {
        messageId: sentMessageId,
        recipient: {
          userId: recipient.Id,
          name: recipient.Name,
          whatsAppId,
          phoneNumber: recipient.Phone_Number,
        },
      },
    };
  }

  private getSanitizedAccessToken(): string {
    let accessToken = (
      process.env.WHATSAPP_ACCESS_TOKEN ||
      process.env.WHATSAPP_TOKEN ||
      ''
    ).trim();
    accessToken = accessToken.replace(/^[\\"'`\s]+|[\\"'`\s]+$/g, '');
    if (accessToken.toLowerCase().startsWith('bearer ')) {
      accessToken = accessToken.slice(7).trim();
    }
    return accessToken;
  }

  private mapMimeTypeToExtension(mimeType?: string): string {
    const normalized = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const mimeMap: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'audio/ogg': '.ogg',
      'audio/opus': '.opus',
      'audio/mpeg': '.mp3',
      'audio/mp3': '.mp3',
      'audio/aac': '.aac',
      'audio/mp4': '.m4a',
      'audio/m4a': '.m4a',
      'audio/amr': '.amr',
    };
    return mimeMap[normalized] || '.bin';
  }

  /**
   * Two-step Meta Cloud API media download:
   * 1. Fetches temporary media URL + metadata by mediaId.
   * 2. Downloads binary bytes, validates size & SHA-256, writes to mounted MinIO directory,
   *    and returns the constructed MinIO object URL.
   */
  async downloadMedia(
    mediaId: string,
    activityId: string,
    messageId: string,
  ): Promise<{
    filePath: string;
    fileSlug: string;
    relativeKey: string;
    mediaBaseUrl: string | null;
    mediaUrl: string | null;
    mimeType: string;
    sha256: string;
    size: number;
  }> {
    const accessToken = this.getSanitizedAccessToken();
    if (!accessToken) {
      throw new BadRequestException('WHATSAPP_ACCESS_TOKEN is not configured');
    }

    const apiVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
    const maxBytes = Number(process.env.WHATSAPP_MEDIA_MAX_BYTES) || 16777216;
    const mediaDir = (process.env.WHATSAPP_MEDIA_DIR || './uploads/whatsapp-media').trim();
    const minioBaseUrl = (
      process.env.MEDIA_BASE_URL ||
      process.env.MINIO_MEDIA_BASE_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');

    // Step A: Fetch media download URL & metadata
    const metaUrl = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(mediaId)}`;
    const metaRes = await axios.get(metaUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const { url: downloadUrl, mime_type: mimeType, sha256, file_size: fileSize } =
      metaRes.data || {};
    if (!downloadUrl) {
      throw new BadRequestException(`Meta media metadata missing download URL for ${mediaId}`);
    }

    // Step B: Validate declared size
    if (fileSize && Number(fileSize) > maxBytes) {
      throw new BadRequestException(
        `Media size (${fileSize} bytes) exceeds limit (${maxBytes} bytes)`,
      );
    }

    // Step C: Download binary payload
    const binaryRes = await axios.get(downloadUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: 'arraybuffer',
    });

    const buffer = Buffer.isBuffer(binaryRes.data)
      ? binaryRes.data
      : Buffer.from(binaryRes.data);

    if (buffer.length > maxBytes) {
      throw new BadRequestException(
        `Downloaded media (${buffer.length} bytes) exceeds limit (${maxBytes} bytes)`,
      );
    }

    // Step D: Verify SHA-256 checksum if provided by Meta
    const actualSha256 = createHash('sha256').update(buffer).digest('hex');
    if (sha256 && actualSha256.toLowerCase() !== String(sha256).toLowerCase()) {
      throw new BadRequestException(`Media SHA-256 checksum mismatch for ${mediaId}`);
    }

    // Step E: Persist to mounted MinIO storage directory
    const safeActivityId = String(activityId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeMessageId = String(messageId || randomUUID()).replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = this.mapMimeTypeToExtension(mimeType);
    const fileName = `${safeMessageId}${ext}`;
    const fileSlug = `${safeActivityId}/${fileName}`;
    const targetDir = path.resolve(mediaDir, safeActivityId);
    const filePath = path.join(targetDir, fileName);

    await fs.promises.mkdir(targetDir, { recursive: true });
    await fs.promises.writeFile(filePath, buffer);

    if (
      this.r2StorageService?.isEnabled() &&
      this.r2StorageService.shouldUploadMimeType(mimeType)
    ) {
      try {
        await this.r2StorageService.uploadBuffer(
          fileSlug,
          buffer,
          mimeType || 'application/octet-stream',
        );
        winstonLog.info(`Uploaded WhatsApp media [${fileSlug}] to Cloudflare R2`);
      } catch (r2Err: any) {
        winstonLog.error(
          `Failed to upload WhatsApp media [${fileSlug}] to Cloudflare R2: ${r2Err?.message || r2Err}`,
        );
      }
    }

    const mediaBaseUrl = minioBaseUrl || null;
    const mediaUrl = mediaBaseUrl ? `${mediaBaseUrl}/${fileSlug}` : null;

    winstonLog.info(
      `Saved WhatsApp media [${mediaId}] (${buffer.length} bytes) to ${filePath}`,
    );

    return {
      filePath,
      fileSlug,
      relativeKey: fileSlug,
      mediaBaseUrl,
      mediaUrl,
      mimeType: mimeType || 'application/octet-stream',
      sha256: actualSha256,
      size: buffer.length,
    };
  }
}

