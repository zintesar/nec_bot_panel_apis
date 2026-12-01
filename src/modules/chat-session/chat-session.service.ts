import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Op } from 'sequelize';
import {
  CHAT_ACTIVITY_REPOSITORY,
  CUSTOMER_REPOSITORY,
  REDIS_CONNECTION,
} from '@config/constants';
import {
  ChatActivityModel,
  ChatActivityStatus,
  CustomerModel,
} from '@models/index';
import { winstonLog } from '@config/winstonLog';

export const WHATSAPP_SESSION_CACHE_PREFIX = 'wa_session:';
export const WHATSAPP_ACTIVITY_INDEX_PREFIX = 'wa_activity_key:';
export const WHATSAPP_SESSION_CACHE_TTL_SECONDS = 3600; // 1 hour

export interface CachedWhatsAppSession {
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerWaId: number;
  activityId: string;
  status: number;
  agentId: string | null;
}

@Injectable()
export class ChatSessionService {
  constructor(
    @Inject(CHAT_ACTIVITY_REPOSITORY)
    private readonly chatActivityRepository: typeof ChatActivityModel,
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customerRepository: typeof CustomerModel,
    @Optional() @Inject(REDIS_CONNECTION) private readonly redisClient?: any,
  ) {}

  /**
   * Builds the Redis cache key for a WhatsApp customer session using normalized digits.
   */
  buildSessionCacheKey(customerPhone: string, cleanDigits: string): string {
    return `${WHATSAPP_SESSION_CACHE_PREFIX}${cleanDigits || customerPhone}`;
  }

  /**
   * Reads and parses a cached customer + chat activity session from Redis.
   * Returns null on cache miss, invalid JSON, or Redis failure.
   */
  async getCachedSession(cacheKey: string): Promise<CachedWhatsAppSession | null> {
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
  async setCachedSession(cacheKey: string, session: CachedWhatsAppSession): Promise<void> {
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
  async invalidateSessionCacheByActivityId(activityId: string): Promise<void> {
    if (!this.redisClient || !activityId) return;
    try {
      const indexKey = `${WHATSAPP_ACTIVITY_INDEX_PREFIX}${activityId}`;
      const sessionKey = await this.redisClient.get(indexKey);
      if (sessionKey) {
        await this.redisClient.del(sessionKey);
      }
      await this.redisClient.del(indexKey);
    } catch (err: any) {
      winstonLog.warn(
        `Redis session cache invalidation failed for activity ${activityId}: ${err?.message || err}`,
      );
    }
  }

  /**
   * Resolves the customer and active chat session from Redis first, falling back to DB on miss.
   * Transitions WAITING sessions to AI_ACTIVE and caches newly resolved sessions in Redis.
   */
  async resolveCustomerAndSession(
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
        await this.setCachedSession(cacheKey, {
          ...cached,
          status: ChatActivityStatus.AI_ACTIVE,
        });
        winstonLog.info(
          `Promoted cached session [${chatActivity.Activity_Id}] from WAITING to AI_ACTIVE`,
        );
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
  async findOrCreateCustomer(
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
        [Op.or]:
          whereCustomer.length > 0
            ? whereCustomer
            : [{ Phone_Number: customerInfo.phone_number }],
      },
    });
    if (existing) {
      winstonLog.info(
        `Found existing customer [${existing.Id}] for WhatsApp ID [${customerInfo.wa_id}]`,
      );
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
  async findOrCreateChatActivity(customerId: string): Promise<any> {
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
      winstonLog.info(
        `Promoted DB session [${existing.Activity_Id}] from WAITING to AI_ACTIVE`,
      );
    } else {
      winstonLog.info(
        `Found existing chat activity [${existing.Activity_Id}], status [${existing.Status}]`,
      );
    }

    return existing;
  }
}

