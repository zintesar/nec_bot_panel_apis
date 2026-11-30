import {
    CHAT_ACTIVITY_REPOSITORY,
    CHAT_REPOSITORY,
    CUSTOMER_REPOSITORY,
    REDIS_CONNECTION,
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
import { Observable, Subject, interval, merge } from 'rxjs';
import { filter, map } from 'rxjs/operators';
import {
    AssignAgentDto,
    SendWhatsAppTextMessageDto,
    SetPriorityDto,
    UnAssignAgentDto,
} from 'src/dto';
import { randomUUID } from 'crypto';
import * as https from 'https';
import axios from 'axios';
import { Op } from 'sequelize';
import { winstonLog } from '@config/winstonLog';
import moment from 'moment-timezone';
import {
    ExtractedWhatsAppMessage,
    detectLanguageFromText,
    iterTextMessages,
} from './whatsapp-webhook.util';
import { ChatBotService } from './chat-bot.service';
import { EmailSendService } from '../email-send/email-send.service';
import { WebPushService } from '../web-push/web-push.service';

export const WHATSAPP_SESSION_CACHE_PREFIX = 'wa_session:';
export const WHATSAPP_ACTIVITY_INDEX_PREFIX = 'wa_activity_key:';
export const WHATSAPP_SESSION_CACHE_TTL_SECONDS = 3600; // 1 hour

interface CachedWhatsAppSession {
    customerId: string;
    customerName: string;
    customerPhone: string;
    customerWaId: number;
    activityId: string;
    status: number;
    agentId: string | null;
}

@Injectable()
export class ChatActivityService {
    private readonly chatEvents$ = new Subject<{
        activityId: string;
        type: string;
        data: any;
    }>();

    constructor(
        @Inject(CHAT_ACTIVITY_REPOSITORY) private readonly chatActivityRepository: typeof ChatActivityModel,
        @Inject(CHAT_REPOSITORY) private readonly chatRepository: typeof ChatModel,
        @Inject(USER_REPOSITORY) private readonly userRepository: typeof UserModel,
        @Inject(CUSTOMER_REPOSITORY) private readonly customerRepository: typeof CustomerModel,
        private readonly chatBotService: ChatBotService,
        private readonly emailSendService: EmailSendService,
        private readonly webPushService: WebPushService,
        @Optional() @Inject(REDIS_CONNECTION) private readonly redisClient?: any,
    ) {
        if (axios?.defaults && !axios.defaults.httpsAgent) {
            axios.defaults.httpsAgent = new https.Agent({ keepAlive: true });
        }
    }

    /**
     * Emits a real-time chat event to any SSE subscribers listening on the given activityId.
     */
    emitChatEvent(activityId: string, type: string, data: any): void {
        if (!activityId) return;
        this.chatEvents$.next({ activityId, type, data });
    }

    /**
     * Returns an SSE Observable stream of new messages for a chat activity,
     * paired with a 25s heartbeat to keep proxies/browsers from closing idle connections.
     */
    getChatStream(activityId: string): Observable<MessageEvent> {
        const messages$ = this.chatEvents$.pipe(
            filter((event) => event.activityId === activityId),
            map(
                (event): MessageEvent => ({
                    type: event.type,
                    data: event.data,
                }),
            ),
        );

        const heartbeat$ = interval(25000).pipe(
            map(
                (): MessageEvent => ({
                    type: 'heartbeat',
                    data: { ts: Date.now() },
                }),
            ),
        );

        return merge(messages$, heartbeat$);
    }

    /**
     * Builds the Redis cache key for a WhatsApp customer session using normalized digits.
     */
    private buildSessionCacheKey(customerPhone: string, cleanDigits: string): string {
        return `${WHATSAPP_SESSION_CACHE_PREFIX}${cleanDigits || customerPhone}`;
    }

    /**
     * Reads and parses a cached customer + chat activity session from Redis.
     * Returns null on cache miss, invalid JSON, or Redis failure.
     */
    private async getCachedSession(cacheKey: string): Promise<CachedWhatsAppSession | null> {
        if (!this.redisClient) return null;
        try {
            const raw = await this.redisClient.get(cacheKey);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed?.customerId && parsed?.activityId) {
                return parsed as CachedWhatsAppSession;
            }
        } catch (err: any) {
            winstonLog.warn(`Redis session cache read failed for ${cacheKey}: ${err?.message || err}`);
        }
        return null;
    }

    /**
     * Stores the customer + chat activity session in Redis along with an activityId reverse-index key.
     */
    private async setCachedSession(cacheKey: string, session: CachedWhatsAppSession): Promise<void> {
        if (!this.redisClient) return;
        try {
            await this.redisClient.setEx(
                cacheKey,
                WHATSAPP_SESSION_CACHE_TTL_SECONDS,
                JSON.stringify(session),
            );
            await this.redisClient.setEx(
                `${WHATSAPP_ACTIVITY_INDEX_PREFIX}${session.activityId}`,
                WHATSAPP_SESSION_CACHE_TTL_SECONDS,
                cacheKey,
            );
        } catch (err: any) {
            winstonLog.warn(`Redis session cache write failed for ${cacheKey}: ${err?.message || err}`);
        }
    }

    /**
     * Evicts a cached session and its reverse-index key when chat status or agent assignment changes.
     */
    private async invalidateSessionCacheByActivityId(activityId: string): Promise<void> {
        if (!this.redisClient || !activityId) return;
        try {
            const indexKey = `${WHATSAPP_ACTIVITY_INDEX_PREFIX}${activityId}`;
            const sessionKey = await this.redisClient.get(indexKey);
            if (sessionKey) {
                await this.redisClient.del(sessionKey);
            }
            await this.redisClient.del(indexKey);
        } catch (err: any) {
            winstonLog.warn(`Redis session cache invalidation failed for activity ${activityId}: ${err?.message || err}`);
        }
    }

    /**
     * Resolves the customer and active chat session from Redis first, falling back to DB on miss.
     * Transitions WAITING sessions to AI_ACTIVE and caches newly resolved sessions in Redis.
     */
    private async resolveCustomerAndSession(
        customerInfo: { phone_number: string; name: string; wa_id: number },
        cleanDigits: string,
    ): Promise<{ customer: any; chatActivity: any; activityId: string }> {
        const cacheKey = this.buildSessionCacheKey(customerInfo.phone_number, cleanDigits);

        // 1. Attempt fast-path lookup in Redis to avoid 2 DB SELECT queries per message
        const cached = await this.getCachedSession(cacheKey);

        if (cached) {
            winstonLog.info(
                `Session cache HIT [${cacheKey}] -> customer [${cached.customerId}], activity [${cached.activityId}], status [${cached.status}]`,
            );

            // Reconstruct lightweight plain objects matching the shape expected downstream
            const customer = {
                Id: cached.customerId,
                Name: cached.customerName,
                Phone_Number: cached.customerPhone,
                WhatsApp_Id: cached.customerWaId,
            };
            const chatActivity = {
                Activity_Id: cached.activityId,
                Customer_Id: cached.customerId,
                Agent_Id: cached.agentId,
                Status: cached.status,
            };

            // Promote WAITING sessions to AI_ACTIVE in both DB and Redis when a new message arrives
            if (chatActivity.Status === ChatActivityStatus.WAITING) {
                chatActivity.Status = ChatActivityStatus.AI_ACTIVE;
                await this.chatActivityRepository.update(
                    { Status: ChatActivityStatus.AI_ACTIVE },
                    { where: { Activity_Id: chatActivity.Activity_Id } },
                );
                await this.setCachedSession(cacheKey, { ...cached, status: ChatActivityStatus.AI_ACTIVE });
                winstonLog.info(`Promoted cached session [${chatActivity.Activity_Id}] from WAITING to AI_ACTIVE`);
            }

            return { customer, chatActivity, activityId: cached.customerId };
        }

        // 2. Cache MISS: resolve/create customer and active session in DB
        winstonLog.info(`Session cache MISS [${cacheKey}] -> querying database`);
        const customer = await this.findOrCreateCustomer(customerInfo, cleanDigits);
        const chatActivity = await this.findOrCreateChatActivity(customer.Id);
        const activityId = chatActivity.Activity_Id || customer.Id;

        // 3. Populate Redis cache so subsequent messages from this customer skip DB lookups
        await this.setCachedSession(cacheKey, {
            customerId: customer.Id,
            customerName: customer.Name || customerInfo.name,
            customerPhone: customer.Phone_Number || customerInfo.phone_number,
            customerWaId: customer.WhatsApp_Id ?? customerInfo.wa_id,
            activityId,
            status: chatActivity.Status ?? ChatActivityStatus.AI_ACTIVE,
            agentId: chatActivity.Agent_Id ?? null,
        });
        winstonLog.info(
            `Cached session [${cacheKey}] -> customer [${customer.Id}], activity [${activityId}], status [${chatActivity.Status}] (TTL: ${WHATSAPP_SESSION_CACHE_TTL_SECONDS}s)`,
        );

        return { customer, chatActivity, activityId: customer.Id };
    }

    /**
     * Looks up an existing customer by WhatsApp ID or phone number variants, creating one if absent.
     */
    private async findOrCreateCustomer(
        customerInfo: { phone_number: string; name: string; wa_id: number },
        cleanDigits: string,
    ): Promise<any> {
        const whereCustomer: any[] = [];
        if (customerInfo.wa_id > 0) {
            whereCustomer.push({ WhatsApp_Id: customerInfo.wa_id });
        }
        if (customerInfo.phone_number) {
            whereCustomer.push({ Phone_Number: customerInfo.phone_number });
        }
        if (cleanDigits && cleanDigits !== customerInfo.phone_number) {
            whereCustomer.push({ Phone_Number: cleanDigits }, { Phone_Number: `+${cleanDigits}` });
        }

        const existing = await this.customerRepository.findOne({
            where: {
                [Op.or]: whereCustomer.length > 0 ? whereCustomer : [{ Phone_Number: customerInfo.phone_number }],
            },
        });
        if (existing) {
            winstonLog.info(`Found existing customer [${existing.Id}] for WhatsApp ID [${customerInfo.wa_id}]`);
            return existing;
        }

        const created = await this.customerRepository.create({
            Id: randomUUID(),
            Name: customerInfo.name,
            WhatsApp_Id: customerInfo.wa_id,
            Phone_Number: customerInfo.phone_number,
        });
        winstonLog.info(`Created new customer profile for WhatsApp ID: ${customerInfo.wa_id}`);
        return created;
    }

    /**
     * Finds the latest chat activity for a customer or creates a new AI_ACTIVE session.
     * Promotes WAITING sessions to AI_ACTIVE when a new message arrives.
     */
    private async findOrCreateChatActivity(customerId: string): Promise<any> {
        const existing = await this.chatActivityRepository.findOne({
            where: { Customer_Id: customerId },
            order: [['Started_At', 'DESC']],
        });

        if (!existing) {
            const created = await this.chatActivityRepository.create({
                Activity_Id: customerId,
                Customer_Id: customerId,
                Status: ChatActivityStatus.AI_ACTIVE,
                Started_At: new Date(),
                Human_Takeover_At: null,
            });
            winstonLog.info(`Created new chat activity session: ${customerId}`);
            return created;
        }

        if (existing.Status === ChatActivityStatus.WAITING) {
            existing.Status = ChatActivityStatus.AI_ACTIVE;
            await existing.save();
            winstonLog.info(`Promoted DB session [${existing.Activity_Id}] from WAITING to AI_ACTIVE`);
        } else {
            winstonLog.info(`Found existing chat activity [${existing.Activity_Id}], status [${existing.Status}]`);
        }

        return existing;
    }

    /**
     * Processes an individual inbound WhatsApp text message received via Meta webhook:
     * 1. Resolves/registers the customer in CustomerModel.
     * 2. Retrieves or initiates the conversation session in ChatActivityModel.
     * 3. Saves the customer's incoming message to the Chats table.
     * 4. Forwards message text to the external ChatBot API with session metadata.
     * 5. Sends the bot's generated answer back to the customer via Meta WhatsApp Cloud API.
     *
     * @param msg - Extracted WhatsApp message metadata and text content
     * @returns Processing summary containing saved chat, bot response, and outbound delivery info
     */
    async processWhatsAppTextMessage(msg: ExtractedWhatsAppMessage): Promise<any> {
        const timerLabel = `processWhatsAppTextMessage:${msg.messageId || randomUUID()}`;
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
            winstonLog.info(`WhatsApp input [${msg.messageId}] (${detectedLang || 'default'}): ${msg.body}`);

            // -------------------------------------------------------------------------
            // STEP 2 & 3: Resolve Customer & Active Session (Redis cache -> DB fallback)
            // -------------------------------------------------------------------------
            const { customer, chatActivity, activityId: newActivityId } =
                await this.resolveCustomerAndSession(customerInfo, cleanDigits);

            // -------------------------------------------------------------------------
            // STEP 4 & 5: Save inbound message (early return on echo) & call ChatBot API in parallel
            // -------------------------------------------------------------------------
            const messageTimestamp = msg.timestamp
                ? new Date(parseInt(msg.timestamp, 10) * 1000)
                : new Date();

            const fromStr = String(msg.from || msg.sender || '').trim();
            const toStr = String(msg.to || msg.recipient || (msg.isEcho ? '' : (msg.displayPhoneNumber || ''))).trim();

            const chatEntry = {
                Id: randomUUID(),
                Activity_Id: chatActivity.Activity_Id || newActivityId,
                From: fromStr,
                To: toStr,
                Timestamp: messageTimestamp,
                Type: msg.type || 'text',
                Content: msg.body,
                Message_Id: msg.messageId,
                User_type: 'customer',
            };

            if (msg.isEcho) {
                const chat = await this.chatRepository.create(chatEntry);
                this.emitChatEvent(chatEntry.Activity_Id, 'new_message', chat);
                winstonLog.info(`Skipping bot trigger for outgoing echo message: ${msg.messageId}`);
                return { incomingChat: chat };
            }

            // Dispatch push notification to assigned agent if chat is already under human takeover
            if (chatActivity.Status === ChatActivityStatus.HUMAN_ACTIVE) {
                const targetAgentIds = chatActivity.Agent_Id ? [chatActivity.Agent_Id] : null;
                const customerDisplayName = customer.Name || customerPhone;
                const truncatedBody = msg.body
                    ? (msg.body.length > 120 ? `${msg.body.substring(0, 117)}...` : msg.body)
                    : 'New customer message received.';

                this.webPushService.sendPushNotificationToAgents(targetAgentIds, {
                    title: `💬 New message from ${customerDisplayName}`,
                    body: truncatedBody,
                    tag: `chat-${chatActivity.Activity_Id || newActivityId}`,
                    data: {
                        url: `/chat/${chatActivity.Activity_Id || newActivityId}`,
                        activityId: chatActivity.Activity_Id || newActivityId,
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
                this.emitChatEvent(chatEntry.Activity_Id, 'new_message', chat);
                winstonLog.info(
                    `Skipping ChatBot API for message [${msg.messageId}] because session [${chatActivity.Activity_Id || newActivityId}] is in status [${chatActivity.Status}]`,
                );
                return { incomingChat: chat };
            }

            // -------------------------------------------------------------------------
            // STEP 6: Persist incoming message & call ChatBot API concurrently
            // -------------------------------------------------------------------------
            const botPayload = {
                message: msg.body,
                session_id: String(chatActivity.Activity_Id || newActivityId),
                language: detectedLang || 'en',
            };

            winstonLog.info(`Calling ChatBot API for incoming message [${msg.messageId}], session [${botPayload.session_id}]`);
            const [chat, botResponse] = await Promise.all([
                this.chatRepository.create(chatEntry),
                this.callBotApi(botPayload).catch((botErr: any) => {
                    winstonLog.error(`Error calling ChatBot API: ${botErr?.message || botErr}`);
                    return null;
                }),
            ]);
            winstonLog.info(`Saved WhatsApp incoming chat entry: ${msg.messageId}`);
            this.emitChatEvent(chatEntry.Activity_Id, 'new_message', chat);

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
                    await this.escalateToHumanAgents({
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
                    this.escalateToHumanAgents({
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
                winstonLog.warn(`ChatBot API did not return an answer for session [${botPayload.session_id}]`);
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
                    Timestamp: moment().utc().format('YYYY-MM-DD HH:mm:ss'),
                    Type: 'text',
                    Content: botAnswer,
                    Message_Id: sentWhatsAppMessage?.data?.messageId || randomUUID(),
                    User_type: 'bot',
                    Total_Cost_Usd: totalCostUsd,
                    Total_Tokens: totalTokens,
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
     * Escalates a chat activity to human agents:
     * 1. Updates status to HUMAN_ACTIVE (3).
     * 2. Sets Human_Takeover_At timestamp.
     * 3. Finds all active agents with email addresses.
     * 4. Dispatches email notification via EmailSendService.
     */
    private async escalateToHumanAgents(params: {
        chatActivity: ChatActivityModel;
        customerName?: string;
        customerPhone: string;
        activityId: string;
        customerMessage: string;
        alertReason?: string;
    }): Promise<void> {
        const { chatActivity, customerName, customerPhone, activityId, customerMessage, alertReason } = params;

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
        await this.invalidateSessionCacheByActivityId(activityId);

        try {
            const agents = await this.userRepository.findAll({
                where: {
                    User_Type: {
                        [Op.in]: ['agent', 'Agent', 'AGENT'],
                    },
                    Email: {
                        [Op.ne]: null,
                    },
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
                    customer: {
                        name: customerName,
                        phone: customerPhone,
                    },
                    activityId,
                    customerMessage: fullMessage,
                    requestedAt: new Date(),
                });
            } else {
                winstonLog.warn(`No agents with valid email addresses found to receive handoff alert for activity [${activityId}]`);
            }

            // Dispatch Web Push Notification to human agents
            try {
                const customerDisplayName = customerName || customerPhone;
                const truncatedBody = customerMessage
                    ? (customerMessage.length > 120 ? `${customerMessage.substring(0, 117)}...` : customerMessage)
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
                            timestamp: new Date().toISOString(),
                        },
                    },
                );
            } catch (pushErr: any) {
                winstonLog.error(`Error sending push notification for activity [${activityId}]: ${pushErr?.message || pushErr}`);
            }
        } catch (emailErr: any) {
            winstonLog.error(`Error notifying agents for activity [${activityId}]: ${emailErr?.message || emailErr}`);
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

            // Step 4: Extract activity IDs and fetch latest message for each activity
            const activityIds = result.map((act) => act.Activity_Id).filter(Boolean);
            const lastChatMap = new Map<string, any>();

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
                }
            }

            // Step 5: Format activities attaching the last 1 chat
            const formattedResult = result.map((act) => {
                const json = typeof act.toJSON === 'function' ? act.toJSON() : act;
                const lastChat = lastChatMap.get(act.Activity_Id) || null;
                return {
                    ...json,
                    last_chat: lastChat,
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

            // Admin role has unrestricted access to all chat transcripts
            if (userRole === 'admin') {
                return {
                    success: true,
                    data: chatActivity,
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
                    data: chatActivity,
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
            await this.invalidateSessionCacheByActivityId(chatActivity.Activity_Id);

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
            await this.invalidateSessionCacheByActivityId(chatActivity.Activity_Id);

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
     * Sends an outbound WhatsApp text message:
     * 1. Validates target chat activity and enforces role-based access control (Admin, Bot, Agent).
     * 2. Validates recipient phone/WhatsApp number and message text body.
     * 3. Resolves recipient profile from UserModel or CustomerModel by phone number / WhatsApp ID.
     * 4. Prepares API credentials and persists the message entry to the Chats table linked to ChatActivity.
     *
     * @param dto - Outbound WhatsApp message parameters { whatsapp_number, text, chat_activity_id }
     * @param currentUser - Current authenticated user context
     * @returns Delivery confirmation with message ID and recipient info
     */
    async sendWhatsAppTextMessage(dto: SendWhatsAppTextMessageDto, currentUser?: any): Promise<any> {
        const targetNumber = String(dto?.whatsapp_number || '').trim();
        const textBody = String(dto?.text || '').trim();
        const userRole = (currentUser?.User_Type || currentUser?.user_type || '').toLowerCase();
        const currentUserId = currentUser?.id || currentUser?.Id || currentUser?.user_id;

        // -------------------------------------------------------------------------
        // STEP 1: Validate chat activity existence and enforce access control (RBAC)
        // -------------------------------------------------------------------------
        const chatActivity =
            currentUser?.resolvedChatActivity ||
            (await this.chatActivityRepository.findOne({
                where: {
                    Activity_Id: dto.chat_activity_id,
                },
            }));

        if (!chatActivity) {
            throw new BadRequestException('Chat activity not found');
        }

        // Admin role has unrestricted permission to send messages
        if (userRole === 'admin') {
        }

        // Bot system has automated permission to send responses
        if (userRole === 'bot') {
        }

        // Agent role can only send messages to chats assigned to them in active status (3)
        if (userRole === 'agent') {
            const isAssignedToAgent = chatActivity.Agent_Id === currentUserId;
            const isStatusAgentActive = Number(chatActivity.Status) === 3;

            if (!isAssignedToAgent || !isStatusAgentActive) {
                throw new ForbiddenException(
                    'Access denied: You are not assigned to this chat or the chat is not active',
                );
            }
        }

        // -------------------------------------------------------------------------
        // STEP 2: Validate required parameters (recipient number and message text)
        // -------------------------------------------------------------------------
        if (!targetNumber) {
            throw new BadRequestException('Recipient whatsapp_number is required');
        }

        if (!textBody) {
            throw new BadRequestException('Message text body is required');
        }

        // -------------------------------------------------------------------------
        // STEP 3: Resolve recipient profile from UserModel or CustomerModel
        // -------------------------------------------------------------------------
        const cleanNumber = targetNumber.replace(/\D/g, '');
        const waIdNum = parseInt(cleanNumber, 10);

        let recipient: any = currentUser?.resolvedRecipient || null;

        if (!recipient) {
            const whereConditions: any[] = [
                { Phone_Number: targetNumber },
            ];

            if (cleanNumber && cleanNumber !== targetNumber) {
                whereConditions.push({ Phone_Number: cleanNumber });
                whereConditions.push({ Phone_Number: `+${cleanNumber}` });
            }

            if (!isNaN(waIdNum) && waIdNum > 0) {
                whereConditions.push({ WhatsApp_Id: waIdNum });
            }

            // Query UserModel first
            recipient = await this.userRepository.findOne({
                where: {
                    [Op.or]: whereConditions,
                },
            });

            // Fall back to CustomerModel
            if (!recipient && this.customerRepository) {
                recipient = await this.customerRepository.findOne({
                    where: {
                        [Op.or]: whereConditions,
                    },
                });
            }
        }

        if (!recipient) {
            winstonLog.warn(`User with WhatsApp number '${targetNumber}' not found in user table`);
            throw new NotFoundException(`User with WhatsApp number '${targetNumber}' not found in user table`);
        }

        // -------------------------------------------------------------------------
        // STEP 4: Extract valid WhatsApp recipient ID
        // -------------------------------------------------------------------------
        const whatsAppId = recipient.WhatsApp_Id ? String(recipient.WhatsApp_Id) : cleanNumber;
        if (!whatsAppId) {
            throw new BadRequestException(`No valid WhatsApp ID found for user '${recipient.Name || recipient.Id}'`);
        }

        // -------------------------------------------------------------------------
        // STEP 5: Validate Meta WhatsApp Cloud API credentials from environment
        // -------------------------------------------------------------------------
        const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
        let accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || process.env.WHATSAPP_TOKEN || '').trim();
        // Strip accidental leading backslashes, quotes, spaces, or repeated "Bearer " prefix
        accessToken = accessToken.replace(/^[\\"'`\s]+|[\\"'`\s]+$/g, '');
        if (accessToken.toLowerCase().startsWith('bearer ')) {
            accessToken = accessToken.slice(7).trim();
        }
        const apiVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();

        // if (!accessToken) {
        //     throw new BadRequestException('WHATSAPP_ACCESS_TOKEN is not configured in environment variables');
        // }

        if (!phoneNumberId) {
            throw new BadRequestException('WHATSAPP_PHONE_NUMBER_ID is not configured in environment variables');
        }

        const url = process.env.WHATSAPP_API_URL || `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

        // -------------------------------------------------------------------------
        // STEP 6: Dispatch message to Meta WhatsApp Cloud API
        // -------------------------------------------------------------------------
        let metaResponse: any;
        if (accessToken) {
            const requestBody = {
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: whatsAppId,
                type: 'text',
                text: {
                    preview_url: false,
                    body: textBody,
                },
            };

            winstonLog.info(`Sending WhatsApp text message to ${whatsAppId} (user: ${recipient.Id}) via ${url}`);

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
                winstonLog.error(`Error sending WhatsApp message: ${JSON.stringify(errorDetails)}`);
                const errorMessage = error.response?.data?.error?.message || error.message || 'Failed to send WhatsApp message via Meta API';
                throw new BadRequestException(errorMessage);
            }
        }

        // Generate unique message identifier for the outbound message
        const sentMessageId = metaResponse?.messages?.[0]?.id || randomUUID();

        // -------------------------------------------------------------------------
        // STEP 7: Persist outbound message in Chats table and link to ChatActivity
        // -------------------------------------------------------------------------
        if (!currentUser?.skipSaveChat) {
            try {
                let chatActivity: any = null;

                // Prioritize explicitly specified activity ID
                if (dto?.chat_activity_id) {
                    chatActivity = await this.chatActivityRepository.findOne({
                        where: {
                            Activity_Id: dto.chat_activity_id,
                        },
                    });
                }

                // Fall back to most recent activity for the recipient
                if (!chatActivity && recipient?.Id) {
                    chatActivity = await this.chatActivityRepository.findOne({
                        where: {
                            Customer_Id: recipient.Id,
                        },
                        order: [['Started_At', 'DESC']],
                    });
                }

                const activityId = randomUUID();
                if (!chatActivity) {
                    chatActivity = await this.chatActivityRepository.create({
                        Activity_Id: dto?.chat_activity_id || activityId,
                        Customer_Id: recipient.Id,
                        Status: 0,
                        Started_At: new Date(),
                        Human_Takeover_At: null,
                    });
                }

                const chatEntry = {
                    Id: randomUUID(),
                    Activity_Id: chatActivity.Activity_Id || activityId,
                    From: phoneNumberId,
                    To: whatsAppId,
                    Timestamp: new Date(),
                    Type: 'text',
                    Content: textBody,
                    Message_Id: sentMessageId,
                    User_type: userRole
                };

                const savedChat = await this.chatRepository.create(chatEntry);
                this.emitChatEvent(chatEntry.Activity_Id, 'new_message', savedChat);
                winstonLog.info(`Saved sent WhatsApp message entry [${sentMessageId}] to Chats table`);
            } catch (dbError: any) {
                winstonLog.warn(`Message sent to Meta successfully, but failed saving chat entry: ${dbError?.message || dbError}`);
            }
        }

        // -------------------------------------------------------------------------
        // STEP 8: Return delivery confirmation with Meta message ID
        // -------------------------------------------------------------------------
        return {
            success: true,
            message: 'WhatsApp text message sent successfully',
            data: {
                messageId: sentMessageId,
                recipient: {
                    userId: recipient.Id,
                    name: recipient.Name,
                    whatsAppId: whatsAppId,
                    phoneNumber: recipient.Phone_Number,
                },
                // metaResponse,
            },
        };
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
}
