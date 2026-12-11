import type { Message } from './types.js';

export const DEFAULT_GRAPH_API_VERSION = 'v27.0';
export const DEFAULT_GRAPH_HOST = 'graph.facebook.com';

/** What the engine needs from the Graph API. Swap it in tests or to add logging. */
export interface MessagingClient {
  /** Private reply: the first DM, addressed by comment id. One per comment. */
  sendPrivateReply(commentId: string, message: Message): Promise<void>;
  /** A DM addressed by the user's Instagram-scoped id (IGSID). */
  sendMessage(userId: string, message: Message): Promise<void>;
  /** Public reply under the comment. */
  replyToComment(commentId: string, text: string): Promise<void>;
}

export type GraphErrorBody = {
  error?: {
    code?: number | string;
    message?: string;
    type?: string;
    error_subcode?: number | string;
    fbtrace_id?: string;
  };
};

export type GraphClientOptions = {
  /** Page access token (Facebook Login) or Instagram user token (Instagram Login). */
  accessToken: string;
  /** Page id (Facebook Login) or Instagram professional account id (Instagram Login). */
  accountId: string;
  /** Default `v27.0`. */
  apiVersion?: string;
  /** `graph.facebook.com` (default) or `graph.instagram.com` for Instagram Login. */
  host?: string;
  timeoutMs?: number;
  /** Wait before the single retry on a rate limit. */
  sleep?: () => Promise<void>;
  fetch?: typeof fetch;
};

/** Graph error codes that mean "slow down": 4, 17, 613, plus HTTP 429. */
const RATE_LIMIT_CODES = new Set([4, 17, 613]);
const RETRY_BACKOFF_MS = 1_000;
const REQUEST_TIMEOUT_MS = 15_000;

type MessagePayload = {
  recipient: { comment_id: string } | { id: string };
  message: {
    text: string;
    quick_replies?: Array<{ content_type: 'text'; title: string; payload: string }>;
  };
};

function toGraphMessage(message: Message): MessagePayload['message'] {
  return {
    text: message.text,
    ...(message.buttons && message.buttons.length > 0
      ? {
          quick_replies: message.buttons.map((button) => ({
            content_type: 'text' as const,
            title: button.title,
            payload: button.payload ?? button.title,
          })),
        }
      : {}),
  };
}

export class GraphClient implements MessagingClient {
  private readonly baseUrl: string;
  private readonly messagesUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: () => Promise<void>;
  private readonly timeoutMs: number;
  private readonly accessToken: string;

  constructor(options: GraphClientOptions) {
    const version = options.apiVersion ?? DEFAULT_GRAPH_API_VERSION;
    const host = options.host ?? DEFAULT_GRAPH_HOST;
    this.accessToken = options.accessToken;
    this.baseUrl = `https://${host}/${encodeURIComponent(version)}`;
    this.messagesUrl = `${this.baseUrl}/${encodeURIComponent(options.accountId)}/messages`;
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.sleep =
      options.sleep ??
      (() => new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS)));
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  async sendPrivateReply(commentId: string, message: Message): Promise<void> {
    await this.post(this.messagesUrl, {
      recipient: { comment_id: commentId },
      message: toGraphMessage(message),
    });
  }

  async sendMessage(userId: string, message: Message): Promise<void> {
    await this.post(this.messagesUrl, {
      recipient: { id: userId },
      message: toGraphMessage(message),
    });
  }

  async replyToComment(commentId: string, text: string): Promise<void> {
    const url = new URL(`${this.baseUrl}/${encodeURIComponent(commentId)}/replies`);
    url.searchParams.set('message', text);
    await this.post(url.toString());
  }

  /** POST with one retry on rate limits. Throws `GraphError` on any other failure. */
  private async post(url: string, payload?: unknown): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers:
          payload === undefined
            ? { Authorization: `Bearer ${this.accessToken}` }
            : {
                Authorization: `Bearer ${this.accessToken}`,
                'Content-Type': 'application/json',
              },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.status >= 200 && response.status < 300) return;

      const body = await readBody(response);
      if (attempt === 0 && isRateLimit(response.status, body)) {
        await this.sleep();
        continue;
      }
      throw new GraphError(response.status, body);
    }
  }
}

export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly graphBody: GraphErrorBody | null,
  ) {
    super(formatGraphFailure(status, graphBody));
    this.name = 'GraphError';
  }

  get code(): number | string | undefined {
    return this.graphBody?.error?.code;
  }

  get subcode(): number | string | undefined {
    return this.graphBody?.error?.error_subcode;
  }
}

function isRateLimit(status: number, body: GraphErrorBody | null): boolean {
  if (status === 429) return true;
  return RATE_LIMIT_CODES.has(Number(body?.error?.code));
}

async function readBody(response: Response): Promise<GraphErrorBody | null> {
  try {
    const body: unknown = await response.json();
    return isGraphErrorBody(body) ? body : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): value is number | string | undefined {
  return value === undefined || typeof value === 'number' || typeof value === 'string';
}

function isGraphErrorBody(value: unknown): value is GraphErrorBody {
  if (!isRecord(value)) return false;
  const error = value.error;
  if (error === undefined) return true;
  return (
    isRecord(error) &&
    isScalar(error.code) &&
    isScalar(error.message) &&
    isScalar(error.type) &&
    isScalar(error.error_subcode) &&
    isScalar(error.fbtrace_id)
  );
}

function formatGraphFailure(status: number, body: GraphErrorBody | null): string {
  const code = body?.error?.code;
  const subcode = body?.error?.error_subcode;
  const detail = [
    code != null ? `code ${code}` : null,
    subcode != null ? `subcode ${subcode}` : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(', ');
  return detail
    ? `Graph API request failed with HTTP ${status} (${detail})`
    : `Graph API request failed with HTTP ${status}`;
}
