import { Injectable, BadRequestException, Inject, Optional } from '@nestjs/common';
import axios from 'axios';
import { winstonLog } from '@config/winstonLog';
import { REDIS_CONNECTION } from '@config/constants';

export const CHATBOT_REDIS_TOKEN_KEY = 'CHATBOT_ACCESS_TOKEN';
export const CHATBOT_TOKEN_TTL_SECONDS = 86400; // 1 day in seconds

export interface BotTokenResponse {
    token: string;
    token_type: string;
    expires_in: number;
}

interface BotTokenCache extends BotTokenResponse {
    expires_at: number;
}

export interface BotMessageRequest {
    message: string;
    session_id: string;
    language?: string;
    [key: string]: any;
}

export interface BotMessageResponse {
    success: boolean;
    answer: string;
    confidence?: number;
    session_id: string;
    awaiting_app_link_reply?: boolean;
    awaiting_rate_reply?: boolean;
    awaiting_txn_reply?: boolean;
    language?: string;
    speech_locale?: string;
    faq_id?: string | null;
    intent?: string | null;
    decision_source?: string;
    detected_language?: string | null;
    whatsapp_url?: string | null;
    human_support?: boolean | null;
    total_cost_usd?: number | null;
    total_tokens?: number | null;
    [key: string]: any;
}

@Injectable()
export class ChatBotService {
    // Shared in-memory token cache across requests (fallback)
    private static tokenCache: BotTokenCache | null = null;

    constructor(
        @Optional()
        @Inject(REDIS_CONNECTION)
        private readonly redisClient?: any,
    ) { }

    /**
     * Resolves the base URL for the external chatbot service from environment variables.
     *
     * @returns Normalized base URL without trailing slashes
     */
    private getBaseUrl(): string {
        const rawUrl = process.env.CHATBOT_BASE_URL || process.env.CALL_BOT_API_URL || '';
        return rawUrl.replace(/\/+$/, '');
    }

    /**
     * Retrieves cached chatbot token from Redis.
     */
    private async getCachedTokenFromRedis(): Promise<{ token: string; tokenType: string } | null> {
        if (!this.redisClient) return null;
        try {
            const cached = await this.redisClient.get(CHATBOT_REDIS_TOKEN_KEY);
            if (!cached) return null;

            try {
                const parsed = JSON.parse(cached);
                if (parsed && typeof parsed === 'object' && parsed.token) {
                    winstonLog.info('Successfully retrieved chatbot token from Redis');
                    return {
                        token: parsed.token,
                        tokenType: parsed.token_type || parsed.tokenType || 'Bearer',
                    };
                }
            } catch {
                // If stored as raw string token
                winstonLog.info('Successfully retrieved raw chatbot token from Redis');
                return {
                    token: cached,
                    tokenType: 'Bearer',
                };
            }
        } catch (err: any) {
            winstonLog.warn(`Error reading chatbot token from Redis: ${err?.message || err}`);
        }
        return null;
    }

    /**
     * Saves chatbot token into Redis with a 1-day (86400 seconds) expiration TTL.
     */
    private async saveTokenToRedis(
        token: string,
        tokenType = 'Bearer',
        ttlSeconds = CHATBOT_TOKEN_TTL_SECONDS,
    ): Promise<void> {
        if (!this.redisClient) return;
        try {
            const payload = JSON.stringify({
                token,
                token_type: tokenType,
            });
            await this.redisClient.setEx(CHATBOT_REDIS_TOKEN_KEY, ttlSeconds, payload);
            winstonLog.info(`Chatbot token successfully saved in Redis for ${ttlSeconds}s (1 day)`);
        } catch (err: any) {
            winstonLog.warn(`Error saving chatbot token to Redis: ${err?.message || err}`);
        }
    }

    /**
     * Removes invalid/expired chatbot token from Redis.
     */
    private async deleteTokenFromRedis(): Promise<void> {
        if (!this.redisClient) return;
        try {
            await this.redisClient.del(CHATBOT_REDIS_TOKEN_KEY);
            winstonLog.info('Chatbot token removed from Redis');
        } catch (err: any) {
            winstonLog.warn(`Error deleting chatbot token from Redis: ${err?.message || err}`);
        }
    }

    /**
     * Authenticates with external chatbot service ({CHATBOT_BASE_URL}/login)
     * and saves the token in Redis for 1 day (86400s).
     * Also supports directly saving a given token if provided.
     *
     * @param credentials - Optional username/password or direct token override
     * @returns Bot token metadata { token, token_type, expires_in }
     */
    async botLogin(credentials?: { username?: string; password?: string; token?: string }): Promise<BotTokenResponse> {
        const ONE_DAY_SECONDS = CHATBOT_TOKEN_TTL_SECONDS; // 86400s (1 day)

        // If a direct token was provided, save it directly to Redis for 1 day
        if (credentials?.token) {
            const directToken = credentials.token;
            const tokenType = 'Bearer';

            winstonLog.info('Direct token provided to botLogin. Storing in Redis for 1 day (86400s)');
            await this.saveTokenToRedis(directToken, tokenType, ONE_DAY_SECONDS);

            // Also keep in-memory cache synced
            ChatBotService.tokenCache = {
                token: directToken,
                token_type: tokenType,
                expires_in: ONE_DAY_SECONDS,
                expires_at: Date.now() + ONE_DAY_SECONDS * 1000,
            };

            return {
                token: directToken,
                token_type: tokenType,
                expires_in: ONE_DAY_SECONDS,
            };
        }

        // Step 1: Resolve base URL and authentication credentials
        const baseUrl = this.getBaseUrl();
        const loginUrl = `${baseUrl}/login`;

        const username = credentials?.username || process.env.CHATBOT_USERNAME || 'nec-engagement';
        const password = credentials?.password || process.env.CHATBOT_PASSWORD || '6sZzS0ICpguS0yvGlh1JwUCL';

        const payload = { username, password };
        winstonLog.info(`Logging in to chatbot service at: ${loginUrl}`);

        try {
            // Step 2: Post credentials to /login endpoint
            const response = await axios.post(loginUrl, payload, {
                headers: {
                    'Content-Type': 'application/json',
                },
                timeout: 15000,
            });

            const data = response.data;
            const token = data?.token || data?.access_token || data?.jwt;
            const tokenType = data?.token_type || data?.tokenType || 'Bearer';
            const expiresIn = ONE_DAY_SECONDS; // Cache for 1 day as requested

            if (!token) {
                winstonLog.error(`Chatbot login returned successful status but missing token: ${JSON.stringify(data)}`);
                throw new BadRequestException('Chatbot login did not return a valid token');
            }

            // Step 3: Save given token in Redis for 1 day (86400s)
            await this.saveTokenToRedis(token, tokenType, ONE_DAY_SECONDS);

            // Update in-memory fallback cache
            const expiresAt = Date.now() + Math.max(0, (expiresIn - 60)) * 1000;
            ChatBotService.tokenCache = {
                token,
                token_type: tokenType,
                expires_in: expiresIn,
                expires_at: expiresAt,
            };

            winstonLog.info(`Chatbot login success. Token saved in Redis for 1 day (${expiresIn}s)`);

            // Step 4: Return token details
            return {
                token,
                token_type: tokenType,
                expires_in: expiresIn,
            };
        } catch (error: any) {
            const errorDetails = error?.response?.data || error?.message || error;
            winstonLog.error(`Chatbot login failed at ${loginUrl}: ${JSON.stringify(errorDetails)}`);
            throw error;
        }
    }

    /**
     * Returns an active valid Bearer token, pulling from Redis first,
     * and automatically logging in if missing or expired.
     *
     * @returns Valid token string and token type
     */
    async getValidToken(): Promise<{ token: string; tokenType: string }> {
        // Step 1: Pull token from Redis
        const redisToken = await this.getCachedTokenFromRedis();
        if (redisToken) {
            return redisToken;
        }

        // Step 2: Check fallback in-memory cache for valid unexpired token
        const now = Date.now();
        if (ChatBotService.tokenCache && ChatBotService.tokenCache.expires_at > now) {
            return {
                token: ChatBotService.tokenCache.token,
                tokenType: ChatBotService.tokenCache.token_type || 'Bearer',
            };
        }

        // Step 3: Perform fresh authentication if cached token is missing or expired
        winstonLog.info('Valid chatbot token not found in Redis, performing fresh login');
        const loginRes = await this.botLogin();
        return {
            token: loginRes.token,
            tokenType: loginRes.token_type || 'Bearer',
        };
    }

    /**
     * Calls the external bot API with formatted payload:
     * {
     *   "message": "customer text here",
     *   "session_id": "your-conversation-id",
     *   "language": "en"
     * }
     *
     * Expected response:
     * {
     *   "success": true,
     *   "answer": "text to send to the customer on WhatsApp",
     *   "confidence": 90,
     *   "session_id": "your-conversation-id",
     *   ...
     * }
     *
     * Automatically obtains and attaches Bearer token, and retries once on 401.
     *
     * @param data - Request payload with message and session
     * @param options - Additional axios options (headers, timeout, etc.)
     * @returns Bot response object
     */
    async callBotApi(data: BotMessageRequest | any, options?: any): Promise<BotMessageResponse | any> {
        // Step 1: Resolve target bot endpoint URL and request headers
        const url = `${this.getBaseUrl()}/chat`;
        console.log("🚀 ~ ChatBotService ~ callBotApi ~ url:", url)
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            ...(options?.headers || {}),
        };

        // Step 2: Normalize and format payload to contract { message, session_id, language }
        const payload: BotMessageRequest = {
            message: String(data?.message ?? data?.text ?? data?.body ?? ''),
            session_id: String(data?.session_id ?? data?.sessionId ?? data?.activity_id ?? data?.Activity_Id ?? ''),
            language: String(data?.language ?? data?.lang ?? 'en'),
            ...(typeof data === 'object' ? data : {}),
        };
        // Enforce required field values
        payload.message = String(data?.message ?? data?.text ?? data?.body ?? '');
        payload.session_id = String(data?.session_id ?? data?.sessionId ?? data?.activity_id ?? data?.Activity_Id ?? '');
        payload.language = String(data?.language ?? data?.lang ?? 'en');

        // Step 3: Retrieve valid Bearer token and attach Authorization header
        try {
            const { token, tokenType } = await this.getValidToken();
            if (token) {
                headers['Authorization'] = `${tokenType} ${token}`;
            }
        } catch (err: any) {
            winstonLog.warn(`Could not obtain bot login token, falling back to CALL_BOT_API_KEY: ${err?.message || err}`);
            if (process.env.CALL_BOT_API_KEY) {
                headers['Authorization'] = `Bearer ${process.env.CALL_BOT_API_KEY}`;
            }
        }

        const bodyStr = JSON.stringify(payload);
        winstonLog.info(`calling nec bot api on url: ${url}`);
        winstonLog.info(`calling nec bot api with body: ${bodyStr}`);

        // Step 4: Dispatch HTTP POST to external bot endpoint
        try {
            const response = await axios.post(url, payload, {
                headers,
                timeout: options?.timeout || 20000,
            });

            winstonLog.info(`call nec bot api success`);
            winstonLog.info(`call nec bot api response: ${JSON.stringify(response.data)}`);
            return response.data;
        } catch (error: any) {
            // Step 5: Handle 401 Unauthorized with token refresh and automatic retry
            if (error?.response?.status === 401 && !options?._isRetry) {
                winstonLog.warn('Bot API returned 401 Unauthorized. Refreshing token and retrying...');
                ChatBotService.tokenCache = null;
                await this.deleteTokenFromRedis();
                try {
                    const freshLogin = await this.botLogin();
                    if (freshLogin?.token) {
                        headers['Authorization'] = `${freshLogin.token_type || 'Bearer'} ${freshLogin.token}`;
                        const retryResponse = await axios.post(url, payload, {
                            headers,
                            timeout: options?.timeout || 20000,
                        });
                        winstonLog.info('Bot API retry after 401 succeeded');
                        return retryResponse.data;
                    }
                } catch (retryErr: any) {
                    winstonLog.error(`Bot API retry after 401 failed: ${retryErr?.message || retryErr}`);
                }
            }

            winstonLog.error(`Error calling nec bot api on url: ${url}`);
            winstonLog.error(`Error calling nec bot api with body: ${bodyStr}`);
            winstonLog.error(`Error calling nec bot api with error: ${error?.message || error}`);
            return error;
        }
    }

    /**
     * Convenience method to send a customer message to the bot.
     *
     * @param message - User text message
     * @param sessionId - Conversation / activity identifier
     * @param language - Language code (defaults to 'en')
     * @returns Bot response
     */
    async sendMessageToBot(
        message: string,
        sessionId: string,
        language: string = 'en',
    ): Promise<BotMessageResponse> {
        // Step 1: Forward parameters to callBotApi
        return await this.callBotApi({
            message,
            session_id: sessionId,
            language,
        });
    }
}
