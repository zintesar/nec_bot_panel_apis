import {
    CHAT_ACTIVITY_REPOSITORY,
    CHAT_REPOSITORY,
    CUSTOMER_REPOSITORY,
    USER_REPOSITORY,
} from '@config/constants';
import {
    ChatActivityModel,
    ChatModel,
    UserModel,
    ChatActivityStatus,
    CustomerModel,
} from '@models/index';
import {
    Injectable,
    Inject,
    Optional,
    MessageEvent,
    BadRequestException,
    NotFoundException,
    ForbiddenException,
    UnauthorizedException,
    HttpException,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import {
    AssignAgentDto,
    MarkMessagesReadDto,
    SendWhatsAppTextMessageDto,
    SetPriorityDto,
    UnAssignAgentDto,
} from 'src/dto';
import { ExtractedWhatsAppStatus } from './whatsapp-webhook.util';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Op } from 'sequelize';
import { winstonLog } from '@config/winstonLog';
import moment from 'moment-timezone';
import {
    ExtractedWhatsAppMessage,
    detectLanguageFromText,
} from './whatsapp-webhook.util';
import { ChatBotService } from './chat-bot.service';
import { WebPushService } from '../web-push/web-push.service';
import { ChatStreamService } from '../chat-stream/chat-stream.service';
import { ChatSessionService } from '../chat-session/chat-session.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { R2StorageService } from '../storage/r2-storage.service';
import { Readable } from 'stream';

@Injectable()
export class ChatActivityService {
    constructor(
        @Inject(CHAT_ACTIVITY_REPOSITORY) private readonly chatActivityRepository: typeof ChatActivityModel,
        @Inject(CHAT_REPOSITORY) private readonly chatRepository: typeof ChatModel,
        @Inject(USER_REPOSITORY) private readonly userRepository: typeof UserModel,
        @Inject(CUSTOMER_REPOSITORY) private readonly customerRepository: typeof CustomerModel,
        private readonly chatBotService: ChatBotService,
        private readonly webPushService: WebPushService,
        private readonly chatStreamService: ChatStreamService,
        private readonly chatSessionService: ChatSessionService,
        private readonly whatsAppService: WhatsAppService,
        @Optional() private readonly r2StorageService?: R2StorageService,
    ) { }

    /**
     * Emits a real-time chat event to any SSE subscribers listening on the given activityId.
     */
    emitChatEvent(activityId: string, type: string, data: any): void {
        this.chatStreamService.emitChatEvent(activityId, type, data);
    }

    /**
     * Returns an SSE Observable stream of new messages for a chat activity.
     */
    getChatStream(activityId: string): Observable<MessageEvent> {
        return this.chatStreamService.getChatStream(activityId);
    }

    /**
     * Backwards-compatible alias for `processWhatsAppMessage`.
     */
    async processWhatsAppTextMessage(msg: ExtractedWhatsAppMessage): Promise<any> {
        return this.processWhatsAppMessage(msg);
    }

    /**
     * Processes an individual inbound WhatsApp message (`text`, `image`, or `audio`) received via Meta webhook:
     * 1. Resolves/registers the customer and active session.
     * 2. Downloads inbound media (if image/audio) to mounted MinIO storage.
     * 3. Saves the customer's incoming message to the Chats table and emits SSE `new_message`.
     * 4. Forwards message text / media marker to the external ChatBot API.
     * 5. Sends the bot's generated answer back to the customer via Meta WhatsApp Cloud API.
     */
    async processWhatsAppMessage(msg: ExtractedWhatsAppMessage): Promise<any> {
        const timerLabel = `processWhatsAppMessage:${msg.messageId || randomUUID()}`;
        console.time(timerLabel);
        try {
            // -------------------------------------------------------------------------
            // STEP 1: Normalize customer telephone number and extract metadata
            // -------------------------------------------------------------------------
            const customerPhone = String(msg.sender || msg.from || '').trim();
            const cleanDigits = customerPhone.replace(/\D/g, '');
            const customerWaId = parseInt(cleanDigits, 10) || 0;

            const customerInfo = {
                phone_number: customerPhone,
                name: msg.name || customerPhone,
                wa_id: customerWaId,
            };

            const detectedLang = detectLanguageFromText(msg.body);
            winstonLog.info(`WhatsApp input [${msg.messageId}] (${msg.type}, ${detectedLang || 'default'}): ${msg.body || '[media]'}`);

            // -------------------------------------------------------------------------
            // STEP 2 & 3: Resolve Customer & Active Session (Redis cache -> DB fallback)
            // -------------------------------------------------------------------------
            const { customer, chatActivity, activityId: newActivityId } =
                await this.chatSessionService.resolveCustomerAndSession(customerInfo, cleanDigits);

            const resolvedActivityId = chatActivity.Activity_Id || newActivityId;
            const isMedia = (msg.type === 'image' || msg.type === 'audio') && Boolean(msg.media?.id);

            let downloadedMedia: {
                filePath: string;
                fileSlug?: string;
                relativeKey: string;
                mediaBaseUrl?: string | null;
                mediaUrl: string | null;
                mimeType: string;
                sha256: string;
                size: number;
            } | null = null;

            if (isMedia && msg.media?.id) {
                try {
                    downloadedMedia = await this.whatsAppService.downloadMedia(
                        msg.media.id,
                        resolvedActivityId,
                        msg.messageId,
                    );
                } catch (mediaErr: any) {
                    winstonLog.error(
                        `Failed to download WhatsApp media [${msg.media.id}] for message [${msg.messageId}]: ${mediaErr?.message || mediaErr}`,
                    );
                }
            }

            // -------------------------------------------------------------------------
            // STEP 4 & 5: Save inbound message (early return on echo) & call ChatBot API in parallel
            // -------------------------------------------------------------------------
            const messageTimestamp = msg.timestamp
                ? new Date(parseInt(msg.timestamp, 10) * 1000)
                : new Date();

            const fromStr = String(msg.from || msg.sender || '').trim();
            const toStr = String(msg.to || msg.recipient || (msg.isEcho ? '' : (msg.displayPhoneNumber || ''))).trim();
            const fallbackMediaContent = msg.type === 'image' ? '[Image]' : msg.type === 'audio' ? '[Audio]' : '';

            const chatEntry = {
                Id: randomUUID(),
                Activity_Id: resolvedActivityId,
                From: fromStr,
                To: toStr,
                Timestamp: messageTimestamp,
                Type: msg.type || 'text',
                Content: msg.body || fallbackMediaContent,
                Message_Id: msg.messageId,
                User_type: 'customer',
                Is_Read: false,
                ...(isMedia
                    ? {
                        Media_Id: msg.media?.id || null,
                        Media_Url: downloadedMedia?.fileSlug || downloadedMedia?.relativeKey || null,
                        Media_Mime_Type: downloadedMedia?.mimeType || msg.media?.mimeType || null,
                        Media_Sha256: downloadedMedia?.sha256 || msg.media?.sha256 || null,
                        Media_Size: downloadedMedia?.size ?? null,
                        Is_Voice: msg.type === 'audio' ? Boolean(msg.media?.isVoice) : null,
                    }
                    : {}),
            };

            if (msg.isEcho) {
                const chat = await this.chatRepository.create(chatEntry);
                this.emitChatEvent(chatEntry.Activity_Id, 'new_message', this.formatChatWithMediaUrl(chat));
                winstonLog.info(`Skipping bot trigger for outgoing echo message: ${msg.messageId}`);
                return { incomingChat: chat };
            }

            // Dispatch push notification to assigned agent if chat is already under human takeover
            if (chatActivity.Status === ChatActivityStatus.HUMAN_ACTIVE) {
                const targetAgentIds = chatActivity.Agent_Id ? [chatActivity.Agent_Id] : null;
                const customerDisplayName = customer.Name || customerPhone;
                let pushBody: string;
                if (msg.type === 'image') {
                    pushBody = `📷 Image${msg.body ? `: ${msg.body}` : ''}`;
                } else if (msg.type === 'audio') {
                    pushBody = msg.media?.isVoice ? '🎤 Voice message' : '🎵 Audio message';
                } else {
                    pushBody = msg.body
                        ? (msg.body.length > 120 ? `${msg.body.substring(0, 117)}...` : msg.body)
                        : 'New customer message received.';
                }

                this.webPushService.sendPushNotificationToAgents(targetAgentIds, {
                    title: `💬 New message from ${customerDisplayName}`,
                    body: pushBody,
                    tag: `chat-${resolvedActivityId}`,
                    data: {
                        url: `/chat/${resolvedActivityId}`,
                        activityId: resolvedActivityId,
                        customerName: customerDisplayName,
                        customerPhone,
                    },
                }).catch((pushErr) => {
                    winstonLog.error(`Background push notification error for active chat: ${pushErr?.message || pushErr}`);
                });
            }

            // Skip ChatBot API when session is already handled by a human agent or resolved
            if (
                chatActivity.Status === ChatActivityStatus.HUMAN_ACTIVE ||
                chatActivity.Status === ChatActivityStatus.RESOLVED
            ) {
                const chat = await this.chatRepository.create(chatEntry);
                this.emitChatEvent(chatEntry.Activity_Id, 'new_message', this.formatChatWithMediaUrl(chat));
                winstonLog.info(
                    `Skipping ChatBot API for message [${msg.messageId}] because session [${resolvedActivityId}] is in status [${chatActivity.Status}]`,
                );
                return { incomingChat: chat };
            }

            // Escalate inbound image/audio messages in AI mode directly to human agent mode
            if (msg.type === 'image' || msg.type === 'audio') {
                const mediaSummary =
                    msg.body ||
                    (msg.type === 'image'
                        ? '[Customer sent an image]'
                        : msg.media?.isVoice
                            ? '[Customer sent a voice message]'
                            : '[Customer sent an audio message]');

                const [chat] = await Promise.all([
                    this.chatRepository.create(chatEntry),
                    this.whatsAppService.escalateToHumanAgents({
                        chatActivity,
                        customerName: customer.Name,
                        customerPhone,
                        activityId: resolvedActivityId,
                        customerMessage: mediaSummary,
                    }),
                ]);
                this.emitChatEvent(chatEntry.Activity_Id, 'new_message', this.formatChatWithMediaUrl(chat));
                winstonLog.info(
                    `Escalated session [${resolvedActivityId}] to HUMAN_ACTIVE for inbound ${msg.type} message [${msg.messageId}]`,
                );
                return { incomingChat: chat };
            }

            // -------------------------------------------------------------------------
            // STEP 6: Persist incoming message & call ChatBot API concurrently
            // -------------------------------------------------------------------------
            const botMessageText =
                msg.body ||
                (msg.type === 'image'
                    ? '[Customer sent an image]'
                    : msg.type === 'audio'
                        ? (msg.media?.isVoice ? '[Customer sent a voice message]' : '[Customer sent an audio message]')
                        : '');

            const botPayload = {
                message: botMessageText,
                session_id: String(resolvedActivityId),
                language: detectedLang || 'en',
                ...(isMedia
                    ? {
                        media_type: msg.type,
                        ...(downloadedMedia?.mediaUrl ? { media_url: downloadedMedia.mediaUrl } : {}),
                    }
                    : {}),
            };

            winstonLog.info(`Calling ChatBot API for incoming message [${msg.messageId}], session [${botPayload.session_id}]`);
            const MAX_BOT_RETRIES = 3;
            let lastBotError: any = null;

            const callBotApiWithRetries = async (): Promise<any> => {
                for (let attempt = 1; attempt <= MAX_BOT_RETRIES; attempt++) {
                    try {
                        const res = await this.callBotApi(botPayload);
                        if (res instanceof Error) {
                            throw res;
                        }
                        const hasAnswer = Boolean(
                            res?.answer ||
                            res?.data?.answer ||
                            (typeof res === 'string' && res.trim().length > 0),
                        );
                        const hasHumanSupport = Boolean(
                            res?.human_support === true || res?.data?.human_support === true,
                        );
                        if (hasAnswer || hasHumanSupport) {
                            return res;
                        }
                        lastBotError = new Error('ChatBot API returned an empty response');
                        winstonLog.warn(
                            `Attempt ${attempt}/${MAX_BOT_RETRIES} to call ChatBot API for session [${botPayload.session_id}] returned no answer`,
                        );
                    } catch (botErr: any) {
                        lastBotError = botErr;
                        winstonLog.error(
                            `Attempt ${attempt}/${MAX_BOT_RETRIES} to call ChatBot API for session [${botPayload.session_id}] failed: ${botErr?.message || botErr}`,
                        );
                    }
                    if (attempt < MAX_BOT_RETRIES) {
                        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
                    }
                }
                return null;
            };

            const [chat, botResponse] = await Promise.all([
                this.chatRepository.create(chatEntry),
                callBotApiWithRetries(),
            ]);
            winstonLog.info(`Saved WhatsApp incoming chat entry: ${msg.messageId}`);
            this.emitChatEvent(chatEntry.Activity_Id, 'new_message', this.formatChatWithMediaUrl(chat));

            // Extract the 'answer' text returned by chatbot
            const botAnswer = botResponse?.answer || botResponse?.data?.answer || (typeof botResponse === 'string' ? botResponse : null);

            // -------------------------------------------------------------------------
            // STEP 7: Handle human support handoff & outbound WhatsApp reply in parallel
            // -------------------------------------------------------------------------
            let sentWhatsAppMessage: any = null;
            const isHumanRequired = Boolean(
                botResponse?.human_support === true ||
                botResponse?.data?.human_support === true
            );

            const sendBotReplyWithRetries = async () => {
                const MAX_RETRIES = 3;
                let lastSendError: any = null;

                for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
                    try {
                        winstonLog.info(`Sending bot answer via WhatsApp to ${customerPhone} (attempt ${attempt}/${MAX_RETRIES}): ${botAnswer}`);
                        sentWhatsAppMessage = await this.sendWhatsAppTextMessage({
                            whatsapp_number: customerPhone,
                            text: botAnswer,
                            chat_activity_id: chatActivity.Activity_Id || newActivityId,
                        }, {
                            user_type: 'bot',
                            id: 'bot',
                            user_id: 'bot',
                            skipSaveChat: true,
                            resolvedChatActivity: chatActivity,
                            resolvedRecipient: customer,
                        });
                        return;
                    } catch (sendErr: any) {
                        lastSendError = sendErr;
                        winstonLog.error(`Attempt ${attempt}/${MAX_RETRIES} to send WhatsApp message to ${customerPhone} failed: ${sendErr?.message || sendErr}`);
                        if (attempt < MAX_RETRIES) {
                            await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
                        }
                    }
                }

                if (!isHumanRequired) {
                    winstonLog.warn(`WhatsApp delivery to ${customerPhone} failed after ${MAX_RETRIES} attempts. Escalating to human agents.`);
                    await this.whatsAppService.escalateToHumanAgents({
                        chatActivity,
                        customerName: customer.Name,
                        customerPhone,
                        activityId: chatActivity.Activity_Id || newActivityId,
                        customerMessage: msg.body,
                        alertReason: `WhatsApp outbound message failed after ${MAX_RETRIES} retry attempts (Last Error: ${lastSendError?.message || lastSendError}). Please respond to the customer manually.`,
                    });
                }
            };

            const pendingActions: Promise<any>[] = [];
            if (isHumanRequired) {
                winstonLog.info(`Human support requested for session [${chatActivity.Activity_Id || newActivityId}]. Escalating to human agents.`);
                pendingActions.push(
                    this.whatsAppService.escalateToHumanAgents({
                        chatActivity,
                        customerName: customer.Name,
                        customerPhone,
                        activityId: chatActivity.Activity_Id || newActivityId,
                        customerMessage: msg.body,
                    }),
                );
            }
            if (botAnswer) {
                pendingActions.push(sendBotReplyWithRetries());
            } else if (!isHumanRequired) {
                winstonLog.warn(
                    `ChatBot API failed after ${MAX_BOT_RETRIES} attempts for session [${botPayload.session_id}]. Escalating to human agents.`,
                );
                pendingActions.push(
                    this.whatsAppService.escalateToHumanAgents({
                        chatActivity,
                        customerName: customer.Name,
                        customerPhone,
                        activityId: chatActivity.Activity_Id || newActivityId,
                        customerMessage: msg.body || botMessageText,
                        alertReason: `ChatBot API failed after ${MAX_BOT_RETRIES} retry attempts${lastBotError ? ` (Last Error: ${lastBotError?.message || lastBotError})` : ''}. Please respond to the customer manually.`,
                    }),
                );
            }
            if (pendingActions.length > 0) {
                await Promise.all(pendingActions);
            }

            // -------------------------------------------------------------------------
            // STEP 8: Record bot answer and usage metrics in parallel
            // -------------------------------------------------------------------------
            const totalCostUsd = botResponse?.total_cost_usd ?? botResponse?.data?.total_cost_usd ?? null;
            const totalTokens = botResponse?.total_tokens ?? botResponse?.data?.total_tokens ?? null;
            const activityId = chatActivity.Activity_Id || newActivityId;

            const botChatEntry = botAnswer
                ? {
                    Id: randomUUID(),
                    Activity_Id: activityId,
                    From: toStr || process.env.WHATSAPP_PHONE_NUMBER_ID || 'bot',
                    To: customerPhone,
                    // Timestamp: moment().utc().format('YYYY-MM-DD HH:mm:ss'),
                    Timestamp: moment().format('YYYY-MM-DD HH:mm:ss'),
                    Type: 'text',
                    Content: botAnswer,
                    Message_Id: sentWhatsAppMessage?.data?.messageId || randomUUID(),
                    User_type: 'bot',
                    Total_Cost_Usd: totalCostUsd,
                    Total_Tokens: totalTokens,
                    Is_Read: true,
                    Read_At: new Date(),
                    Delivery_Status: 'sent',
                }
                : null;

            const shouldIncrementMetrics = typeof totalCostUsd === 'number' || typeof totalTokens === 'number';

            const [botChat] = await Promise.all([
                botChatEntry ? this.chatRepository.create(botChatEntry) : Promise.resolve(null),
                shouldIncrementMetrics
                    ? this.chatActivityRepository.increment(
                        { Total_Cost_Usd: totalCostUsd || 0, Total_Tokens: totalTokens || 0 },
                        { where: { Activity_Id: activityId } },
                    )
                    : Promise.resolve(null),
            ]);

            if (botChatEntry) {
                winstonLog.info(`Saved bot answer chat entry [${botChatEntry.Id}] for session [${botPayload.session_id}]`);
                if (botChat) {
                    this.emitChatEvent(activityId, 'new_message', botChat);
                }
            }

            // -------------------------------------------------------------------------
            // STEP 9: Assemble and return message processing result
            // -------------------------------------------------------------------------
            const formattedBotResponse =
                botResponse && typeof botResponse === 'object'
                    ? { ...botResponse, total_cost_usd: totalCostUsd, total_tokens: totalTokens }
                    : botResponse;

            return {
                incomingChat: chat,
                botChat,
                botResponse: formattedBotResponse,
                sentWhatsAppMessage,
            };
        } catch (error) {
            winstonLog.error(`error in processing message : ${error?.message || error}`);
            throw new BadRequestException(error);
        } finally {
            console.timeEnd(timerLabel);
        }
    }

    /**
     * Forwards a message payload to the external chatbot service:
     * Delegates to injected ChatBotService.
     *
     * @param data - Payload containing { message, session_id, language }
     * @returns Bot response containing answer, confidence, and metadata
     */
    async callBotApi(data: any): Promise<any> {
        return await this.chatBotService.callBotApi(data);
    }

    /**
     * Authenticates with external chatbot service to obtain and cache JWT bearer token.
     * Delegates to injected ChatBotService.
     *
     * @param body - Optional credentials override { username, password }
     * @returns Token payload { token, token_type, expires_in }
     */
    async botLogin(body?: any): Promise<any> {
        return await this.chatBotService.botLogin(body);
    }

    /**
     * Retrieves a paginated list of chat activities with optional status filtering.
     * By default, returns chats with WAITING (0) and AI_ACTIVE (2) status codes.
     *
     * @param page - Page number (defaults to 1)
     * @param limit - Page size limit (defaults to 15)
     * @param status - Optional status filter (name or numeric code: 0, 1, 2, 3)
     * @returns Paginated chat activity list and metadata
     */
    private getMediaBaseUrl(): string {
        const raw = (
            process.env.MEDIA_BASE_URL ||
            process.env.MINIO_MEDIA_BASE_URL ||
            '/nbapi/media'
        )
            .trim()
            .replace(/\/+$/, '');
        return raw || '/nbapi/media';
    }

    private formatChatWithMediaUrl(chat: any): any {
        if (!chat) return chat;
        const plain = typeof chat.toJSON === 'function' ? chat.toJSON() : { ...chat };
        if (
            plain.Media_Url &&
            !/^https?:\/\//i.test(plain.Media_Url) &&
            !plain.Media_Url.startsWith('/')
        ) {
            plain.Media_Url = `${this.getMediaBaseUrl()}/${plain.Media_Url.replace(/^\/+/, '')}`;
        }
        return plain;
    }

    async getChatList(page: number, limit: number, status?: string): Promise<any> {
        // Step 1: Map status criteria to numeric codes (0=WAITING, 1=RESOLVED, 2=AI ACTIVE, 3=HUMAN ACTIVE)
        let statusFilter: any;

        if (status !== undefined && status !== null && status !== '') {
            const statusMap: Record<string, number> = {
                'waiting': ChatActivityStatus.WAITING,
                'resolved': ChatActivityStatus.RESOLVED,
                'ai_active': ChatActivityStatus.AI_ACTIVE,
                'ai active': ChatActivityStatus.AI_ACTIVE,
                'agent_active': ChatActivityStatus.HUMAN_ACTIVE,
                'human_active': ChatActivityStatus.HUMAN_ACTIVE,
                'agent active': ChatActivityStatus.HUMAN_ACTIVE,
            };

            const lower = typeof status === 'string' ? status.toLowerCase().trim() : '';
            if (statusMap[lower] !== undefined) {
                statusFilter = statusMap[lower];
            } else if (!isNaN(Number(status))) {
                statusFilter = Number(status);
            } else {
                statusFilter = status;
            }
        } else {
            // Default: Show active queue (WAITING and AI ACTIVE)
            statusFilter = [ChatActivityStatus.WAITING, ChatActivityStatus.AI_ACTIVE, ChatActivityStatus.HUMAN_ACTIVE,];
        }

        // Step 2: Normalize pagination bounds
        const pageNum = Number(page) || 1;
        const limitNum = Number(limit) || 15;
        const offset = (pageNum - 1) * limitNum;

        try {
            // Step 3: Query paginated chat activities and aggregate count
            const result = await this.chatActivityRepository.findAll({
                where: {
                    Status: statusFilter,
                },
                include: [
                    {
                        model: this.customerRepository,
                        as: 'customer',
                        attributes: ['Id', 'Name', 'WhatsApp_Id', 'Phone_Number'],
                    },
                    {
                        model: this.userRepository,
                        as: 'agent',
                        attributes: ['Id', 'Name', 'WhatsApp_Id', 'Phone_Number'],
                    },
                ],
                order: [['Started_At', 'DESC']],
                offset,
                limit: limitNum,
            });

            // Step 4: Extract activity IDs and fetch latest message & unread count for each activity
            const activityIds = result.map((act) => act.Activity_Id).filter(Boolean);
            const lastChatMap = new Map<string, any>();
            const unreadCountMap = new Map<string, number>();

            if (activityIds.length > 0) {
                const latestChats = await this.chatRepository.findAll({
                    where: {
                        Activity_Id: {
                            [Op.in]: activityIds,
                        },
                    },
                    order: [['Timestamp', 'DESC']],
                });

                for (const chat of latestChats) {
                    if (!lastChatMap.has(chat.Activity_Id)) {
                        lastChatMap.set(chat.Activity_Id, chat);
                    }
                    if (chat.User_type === 'customer' && chat.Is_Read === false) {
                        unreadCountMap.set(
                            chat.Activity_Id,
                            (unreadCountMap.get(chat.Activity_Id) || 0) + 1,
                        );
                    }
                }
            }

            // Step 5: Format activities attaching the last 1 chat and unread count
            const formattedResult = result.map((act) => {
                const json = typeof act.toJSON === 'function' ? act.toJSON() : act;
                const lastChat = lastChatMap.get(act.Activity_Id) || null;
                return {
                    ...json,
                    last_chat: this.formatChatWithMediaUrl(lastChat),
                    unread_count: unreadCountMap.get(act.Activity_Id) || 0,
                    // chats: lastChat ? [lastChat] : [],
                };
            });

            const total = await this.chatActivityRepository.count({
                where: {
                    Status: statusFilter,
                },
            });

            // Step 6: Return formatted pagination response
            return {
                success: true,
                media_base_url: this.getMediaBaseUrl(),
                data: formattedResult,
                pagination: {
                    page: pageNum,
                    limit: limitNum,
                    total,
                },
            };
        } catch (error: any) {
            winstonLog.error("error in fetching chat list " + error.message);
            throw new BadRequestException("Failed to process message");
        }
    }

    /**
     * Retrieves full conversation details including chats transcript, customer profile,
     * and assigned agent information. Enforces role-based access control.
     *
     * @param chatActivityId - Primary key UUID of the target chat activity
     * @param currentUser - Authenticated user payload from JWT
     * @returns Full chat activity details
     */
    async getChatDetails(chatActivityId: string, currentUser: any): Promise<any> {
        console.log("🚀 ~ ChatActivityService ~ getChatDetails ~ currentUser:", currentUser);

        try {
            // Step 1: Validate request authentication context
            if (!currentUser) {
                throw new UnauthorizedException('Authentication required');
            }

            // Step 2: Query chat activity with eager-loaded relations (chats, customer, agent)
            const chatActivity = await this.chatActivityRepository.findOne({
                where: {
                    Activity_Id: chatActivityId,
                },
                include: [
                    {
                        model: this.chatRepository,
                        as: 'chats',
                        separate: true,
                        order: [['Timestamp', 'ASC']],
                    },
                    {
                        model: this.customerRepository,
                        as: 'customer',
                        attributes: ['Name', 'Phone_Number', 'WhatsApp_Id'],
                    },
                    {
                        model: this.userRepository,
                        as: 'agent',
                        attributes: ['User_Id', 'Name', 'Email'],
                    },
                ],
            });

            // Step 3: Verify chat activity existence
            if (!chatActivity) {
                throw new NotFoundException('Chat activity not found');
            }

            // Step 4: Enforce role-based access control (RBAC)
            const userRole = (currentUser?.User_Type || currentUser?.user_type || '').toLowerCase();
            const currentUserId = currentUser?.id || currentUser?.Id || currentUser?.user_id;

            const formattedActivity =
                typeof chatActivity.toJSON === 'function'
                    ? chatActivity.toJSON()
                    : { ...(chatActivity as any) };
            if (Array.isArray(formattedActivity.chats)) {
                formattedActivity.chats = formattedActivity.chats.map((c: any) =>
                    this.formatChatWithMediaUrl(c),
                );
            }

            // Admin role has unrestricted access to all chat transcripts
            if (userRole === 'admin') {
                return {
                    success: true,
                    media_base_url: this.getMediaBaseUrl(),
                    data: formattedActivity,
                };
            }

            // Agent role can only inspect chats assigned to them in active status (3)
            if (userRole === 'agent') {
                const isAssignedToAgent = chatActivity.Agent_Id === currentUserId;
                const isStatusAgentActive = Number(chatActivity.Status) === 3;

                if (!isAssignedToAgent || !isStatusAgentActive) {
                    throw new ForbiddenException(
                        'Access denied: You are not assigned to this chat or the chat is not active',
                    );
                }

                return {
                    success: true,
                    media_base_url: this.getMediaBaseUrl(),
                    data: formattedActivity,
                };
            }

            throw new ForbiddenException('Access denied: Unauthorized role');
        } catch (error: any) {
            if (error instanceof HttpException) {
                throw error;
            }
            winstonLog.error("error in fetching chat details " + error.message);
            throw new BadRequestException("Failed to process message");
        }
    }

    /**
     * Assigns a chat activity to a human support agent for human takeover.
     * Enforces permission and state validation.
     *
     * @param body - Target chat activity and agent identifiers
     * @param user - Current authenticated user context
     * @returns Updated chat activity model
     */
    async assignAgent(body: AssignAgentDto, user: any): Promise<any> {
        console.log("🚀 ~ ChatActivityService ~ assignAgent ~ user:", user);

        try {
            // Step 1: Validate agent permissions (agents cannot assign chats to other agents)
            if (user.User_Type === 'agent') {
                if (user.User_Id !== body.agent_id && user.Id !== body.agent_id) {
                    throw new ForbiddenException(
                        'Access denied: You are not authorized to perform this action',
                    );
                }
            }

            // Step 2: Locate target chat activity and agent records
            const chatActivity = await this.chatActivityRepository.findOne({
                where: {
                    Activity_Id: body.chat_activity_id,
                },
            });

            let agent
            if (body.agent_id.startsWith('NEC')) {
                agent = await this.userRepository.findOne({
                    where: {
                        user_id: body.agent_id,
                    },
                });
            } else {
                agent = await this.userRepository.findOne({
                    where: {
                        Id: body.agent_id,
                    },
                });
            }


            // Step 3: Validate existence of agent and chat activity
            if (!agent) {
                throw new BadRequestException('Agent not found');
            }

            if (!chatActivity) {
                throw new BadRequestException('Chat not found');
            }

            // Step 4: Validate chat state transitions
            if (chatActivity.Status === 3 && chatActivity.Agent_Id != null) {
                throw new BadRequestException('Agent already assigned');
            }

            if (chatActivity.Status === 1) {
                throw new ForbiddenException('Chat already resolved');
            }

            // Step 5: Assign agent, update status to HUMAN_ACTIVE (3), and set takeover timestamp
            chatActivity.Agent_Id = agent.Id;
            chatActivity.Status = 3;
            chatActivity.Human_Takeover_At = new Date();
            await chatActivity.save();
            await this.chatSessionService.invalidateSessionCacheByActivityId(chatActivity.Activity_Id);

            // Step 6: Return assignment confirmation
            return {
                success: true,
                message: 'Agent assigned successfully',
                data: chatActivity,
            };
        } catch (error: any) {
            winstonLog.error("error in assigning agent " + error.message);
            throw new BadRequestException(error);
        }
    }

    /**
     * Unassigns an agent from a chat activity, reverting status back to AI_ACTIVE (2).
     *
     * @param body - Target chat activity and agent identifiers
     * @param user - Current authenticated user context
     * @returns Updated chat activity model
     */
    async unassignAgent(body: UnAssignAgentDto, user: any): Promise<any> {
        console.log("🚀 ~ ChatActivityService ~ unassignAgent ~ user:", user);

        try {
            // Step 1: Locate target chat activity and agent records
            const chatActivity = await this.chatActivityRepository.findOne({
                where: {
                    Activity_Id: body.chat_activity_id,
                },
            });

            if (!chatActivity) {
                throw new BadRequestException("Chat not found");
            }

            // Step 2: Validate agent permissions (agents cannot assign chats to other agents)
            if (user.User_Type === 'agent') {
                if (user.User_Id !== chatActivity.Agent_Id && user.Id !== chatActivity.Agent_Id) {
                    throw new ForbiddenException(
                        'Access denied: You are not authorized to perform this action',
                    );
                }
            }

            // Step 3: Validate status compatibility (cannot unassign waiting, resolved, or AI handover)
            if (chatActivity.Status === 0) {
                throw new BadRequestException('Chat is still in waiting');
            }

            if (chatActivity.Status === 1) {
                throw new ForbiddenException('Chat already resolved');
            }

            if (chatActivity.Status === 2) {
                throw new BadRequestException('Chat is still in AI handover');
            }

            // Step 4: Clear agent assignment and transition status back to AI_ACTIVE (2)
            chatActivity.Agent_Id = null;
            chatActivity.Status = 2;
            await chatActivity.save();
            await this.chatSessionService.invalidateSessionCacheByActivityId(chatActivity.Activity_Id);

            // Step 5: Return release confirmation
            return {
                success: true,
                message: 'Agent unassigned successfully',
                data: chatActivity,
            };
        } catch (error: any) {
            winstonLog.error("error in unassigning agent " + error.message);
            throw new BadRequestException(error);
        }
    }

    /**
     * Sends an outbound WhatsApp text message by delegating to WhatsAppService.
     */
    async sendWhatsAppTextMessage(dto: SendWhatsAppTextMessageDto, currentUser?: any): Promise<any> {
        return await this.whatsAppService.sendWhatsAppTextMessage(dto, currentUser);
    }

    /**
     * Sets or updates the priority of a specific chat activity.
     *
     * @param dto - Object containing activity UUID (activity_id/chat_activity_id) and priority integer (1-4)
     * @returns Updated chat activity data
     */
    async setPriority(dto: SetPriorityDto): Promise<any> {
        const activityId = dto.activity_id || (dto as any).chat_activity_id || (dto as any).activity_uuid;

        if (!activityId) {
            throw new BadRequestException('Activity UUID is required');
        }

        const priority = Number(dto.priority);
        if (dto.priority === undefined || dto.priority === null || isNaN(priority)) {
            throw new BadRequestException('Valid integer priority is required');
        }

        try {
            const chatActivity = await this.chatActivityRepository.findOne({
                where: {
                    Activity_Id: activityId,
                },
            });

            if (!chatActivity) {
                throw new NotFoundException(`Chat activity not found for UUID: ${activityId}`);
            }

            chatActivity.Priority = priority;
            await chatActivity.save();

            winstonLog.info(`Chat activity [${activityId}] priority updated to ${priority}`);

            return {
                success: true,
                message: 'Priority updated successfully',
                data: chatActivity,
            };
        } catch (error: any) {
            if (error instanceof HttpException) {
                throw error;
            }
            winstonLog.error(`Error setting chat priority: ${error?.message || error}`);
            throw new BadRequestException(error?.message || 'Failed to update priority');
        }
    }

    /**
     * Marks unread customer messages in a chat activity as read by the authenticated agent/admin,
     * and emits a `messages_read` SSE event.
     */
    async markMessagesAsRead(dto: MarkMessagesReadDto, currentUser: any): Promise<any> {
        await this.getChatDetails(dto.chat_activity_id, currentUser);

        const now = new Date();
        const currentUserId = currentUser?.id || currentUser?.Id || currentUser?.user_id || null;
        const whereClause: any = {
            Activity_Id: dto.chat_activity_id,
            User_type: 'customer',
            Is_Read: false,
        };

        if (dto.message_ids && dto.message_ids.length > 0) {
            whereClause.Id = { [Op.in]: dto.message_ids };
        }

        const [updatedCount] = await this.chatRepository.update(
            {
                Is_Read: true,
                Read_At: now,
                Read_By: currentUserId,
            },
            { where: whereClause },
        );

        if (updatedCount > 0) {
            this.emitChatEvent(dto.chat_activity_id, 'messages_read', {
                activityId: dto.chat_activity_id,
                messageIds: dto.message_ids || null,
                readAt: now,
                readBy: currentUserId,
            });
        }

        return {
            success: true,
            updatedCount,
            message: 'Messages marked as read',
        };
    }

    /**
     * Processes outbound WhatsApp message status webhooks (`sent`, `delivered`, `read`, `failed`)
     * with monotonic status progression and emits `message_status` SSE events.
     */
    async processWhatsAppStatusUpdates(statuses: ExtractedWhatsAppStatus[]): Promise<void> {
        if (!Array.isArray(statuses) || statuses.length === 0) {
            return;
        }

        const statusRank: Record<string, number> = {
            sent: 1,
            delivered: 2,
            read: 3,
        };

        for (const item of statuses) {
            try {
                const chat = await this.chatRepository.findOne({
                    where: { Message_Id: item.messageId },
                });

                if (!chat) {
                    continue;
                }

                const existingStatus = (chat.Delivery_Status || '').toLowerCase();
                if (
                    item.status !== 'failed' &&
                    statusRank[existingStatus] &&
                    statusRank[item.status] <= statusRank[existingStatus]
                ) {
                    continue;
                }

                const eventTime =
                    item.timestamp && !isNaN(Number(item.timestamp))
                        ? new Date(Number(item.timestamp) * 1000)
                        : new Date();

                const updatePayload: any = {
                    Delivery_Status: item.status,
                };
                if (item.status === 'delivered') {
                    updatePayload.Delivered_At = eventTime;
                } else if (item.status === 'read') {
                    updatePayload.Read_At = eventTime;
                }

                await this.chatRepository.update(updatePayload, {
                    where: { Id: chat.Id },
                });

                this.emitChatEvent(chat.Activity_Id, 'message_status', {
                    messageId: item.messageId,
                    activityId: chat.Activity_Id,
                    status: item.status,
                    timestamp: eventTime,
                });
            } catch (err: any) {
                winstonLog.error(
                    `Error processing WhatsApp status update for ${item.messageId}: ${err?.message || err}`,
                );
            }
        }
    }

    /**
     * Resolves and authorizes an inbound WhatsApp media file for streaming.
     * Enforces chat-level RBAC via `getChatDetails` and guards against path traversal.
     */
    private resolveMediaMimeType(
        dbMimeType: string | null | undefined,
        fileName: string,
    ): string | null {
        if (dbMimeType && dbMimeType.trim()) {
            return dbMimeType.split(';')[0].trim();
        }
        const ext = path.extname(fileName || '').toLowerCase();
        const audioMimeMap: Record<string, string> = {
            '.ogg': 'audio/ogg',
            '.opus': 'audio/opus',
            '.mp3': 'audio/mpeg',
            '.m4a': 'audio/mp4',
            '.aac': 'audio/aac',
            '.amr': 'audio/amr',
            '.wav': 'audio/wav',
        };
        return audioMimeMap[ext] || null;
    }

    async getMediaFilePath(
        activityId: string,
        fileName: string,
        currentUser: any,
    ): Promise<{
        filePath?: string;
        stream?: Readable;
        contentLength?: number;
        mimeType: string | null;
    }> {
        if (!activityId || !fileName) {
            throw new BadRequestException('Activity ID and file name are required');
        }

        // Reject path-traversal attempts before sanitizing
        if (
            fileName.includes('..') ||
            fileName.includes('/') ||
            fileName.includes('\\') ||
            activityId.includes('..') ||
            activityId.includes('/') ||
            activityId.includes('\\')
        ) {
            throw new BadRequestException('Invalid media path');
        }

        // Reuse getChatDetails RBAC and existence check
        await this.getChatDetails(activityId, currentUser);

        const mediaRoot = path.resolve(
            (process.env.WHATSAPP_MEDIA_DIR || './uploads/whatsapp-media').trim(),
        );
        const safeActivityId = activityId.replace(/[^a-zA-Z0-9._-]/g, '_');
        const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const relativeKey = `${safeActivityId}/${safeFileName}`;
        const resolvedPath = path.resolve(mediaRoot, safeActivityId, safeFileName);

        if (!resolvedPath.startsWith(mediaRoot + path.sep)) {
            throw new BadRequestException('Invalid media path');
        }

        const chat = await this.chatRepository.findOne({
            where: {
                Activity_Id: activityId,
                Media_Url: relativeKey,
            },
        });

        try {
            await fs.promises.access(resolvedPath, fs.constants.R_OK);
            return {
                filePath: resolvedPath,
                mimeType: this.resolveMediaMimeType(chat?.Media_Mime_Type, safeFileName),
            };
        } catch {
            if (this.r2StorageService?.isEnabled()) {
                try {
                    const r2Object = await this.r2StorageService.getObject(relativeKey);
                    return {
                        stream: r2Object.stream,
                        contentLength: r2Object.contentLength,
                        mimeType: this.resolveMediaMimeType(
                            chat?.Media_Mime_Type || r2Object.contentType,
                            safeFileName,
                        ),
                    };
                } catch {
                    throw new NotFoundException('Media file not found');
                }
            }
            throw new NotFoundException('Media file not found');
        }
    }
}
