import { parseCredentials } from './config.js';
import {
  DEFAULT_WINDOWS,
  decideComment,
  decideMessage,
  findRule,
  type IgnoreReason,
  type Windows,
} from './decide.js';
import { GraphClient, type MessagingClient } from './graph-client.js';
import { parseWebhookBody } from './ingress.js';
import { compileRules } from './rules.js';
import { verifySignature } from './signature.js';
import { InMemoryThreadStore, type ThreadStore } from './store.js';
import type {
  CommentEvent,
  CompiledRule,
  MessageEvent,
  Rule,
  WebhookEvent,
} from './types.js';

export type Comment2dmOptions = {
  /** App secret from the Meta app dashboard; signs every webhook POST. */
  appSecret: string;
  /** Any string you choose; Meta echoes it when you subscribe the webhook. */
  verifyToken: string;
  /** Page id (Facebook Login) or Instagram professional account id (Instagram Login). */
  pageId: string;
  /** Page access token, or Instagram user token with Instagram Login. */
  pageToken: string;
  rules: readonly Rule[];
  /** Default: `InMemoryThreadStore` (single process, lost on restart). */
  store?: ThreadStore;
  graph?: {
    /** Default `v27.0`. */
    apiVersion?: string;
    /** Default `graph.facebook.com`; use `graph.instagram.com` with Instagram Login. */
    host?: string;
    timeoutMs?: number;
  };
  /** Replace the Graph client, for tests or custom transport. */
  client?: MessagingClient;
  /** Account ids whose own comments and echoes are ignored. Always includes `pageId`. */
  ownAccountIds?: readonly string[];
  windows?: Partial<Windows>;
  clock?: () => Date;
  /** Called once per processed event, including errors. */
  onResult?: (result: EventResult) => void;
};

export type VerifyQuery =
  | URLSearchParams
  | Record<string, string | string[] | undefined>;

export type HttpReply = { status: number; body: string };

export type SentAction =
  | { type: 'private_reply'; ruleId: string; commentId: string }
  | { type: 'comment_reply'; ruleId: string; commentId: string }
  | { type: 'follow_up'; ruleId: string; userId: string; index: number };

export type EventResult =
  | { outcome: 'sent'; event: WebhookEvent; actions: SentAction[]; warnings: StepError[] }
  | { outcome: 'ignored'; event: WebhookEvent; reason: IgnoreReason }
  | { outcome: 'error'; event: WebhookEvent; error: StepError };

/** Every step an `error` result or a warning can name. Documented in docs/api.md. */
export const ERROR_STEPS = [
  'lookup',
  'claim',
  'private_reply',
  'comment_reply',
  'follow_up',
  'unexpected',
] as const;

export type StepError = {
  step: (typeof ERROR_STEPS)[number];
  error: unknown;
  /** Set when undoing the claim also failed; the user may then be skipped on retry. */
  releaseError?: unknown;
};

async function releaseAfter(
  step: StepError['step'],
  error: unknown,
  claim: { release(): Promise<void> },
): Promise<StepError> {
  try {
    await claim.release();
    return { step, error };
  } catch (releaseError) {
    return { step, error, releaseError };
  }
}

export type AcceptedWebhook =
  | { status: 200; events: WebhookEvent[] }
  | { status: 400 | 403; events: [] };

export type HandledWebhook = {
  status: 200 | 400 | 403;
  results: EventResult[];
};

export type Comment2dm = {
  /** GET handler for Meta's subscription check. 200 with the challenge, else 403. */
  handleVerify(query: VerifyQuery): HttpReply;
  /** Signature check + JSON parse, without sending anything. Use it to ack fast and queue. */
  acceptWebhook(rawBody: string | Uint8Array, signatureHeader: string | null | undefined): AcceptedWebhook;
  /** Runs one event: decide, claim, call the Graph API. Never throws; failures come back as `outcome: "error"`. */
  processEvent(event: WebhookEvent): Promise<EventResult>;
  /** `acceptWebhook` then `processEvent` for each event, in order. */
  handleWebhook(rawBody: string | Uint8Array, signatureHeader: string | null | undefined): Promise<HandledWebhook>;
  readonly rules: readonly CompiledRule[];
};

function firstValue(query: VerifyQuery, key: string): string | undefined {
  if (query instanceof URLSearchParams) return query.get(key) ?? undefined;
  const value = query[key];
  return Array.isArray(value) ? value[0] : value;
}

function decodeBody(rawBody: string | Uint8Array): string {
  return typeof rawBody === 'string'
    ? rawBody
    : new TextDecoder().decode(rawBody);
}

export function createComment2dm(options: Comment2dmOptions): Comment2dm {
  const credentials = parseCredentials({
    appSecret: options.appSecret,
    verifyToken: options.verifyToken,
    pageId: options.pageId,
    pageToken: options.pageToken,
    graphHost: options.graph?.host,
  });
  const rules = compileRules(options.rules);
  const store = options.store ?? new InMemoryThreadStore();
  const client =
    options.client ??
    new GraphClient({
      accessToken: credentials.pageToken,
      accountId: credentials.pageId,
      ...(options.graph?.apiVersion ? { apiVersion: options.graph.apiVersion } : {}),
      ...(options.graph?.host ? { host: options.graph.host.trim() } : {}),
      ...(options.graph?.timeoutMs ? { timeoutMs: options.graph.timeoutMs } : {}),
    });
  const ownAccountIds = new Set([credentials.pageId, ...(options.ownAccountIds ?? [])]);
  const windows: Windows = { ...DEFAULT_WINDOWS, ...options.windows };
  const clock = options.clock ?? (() => new Date());

  function report(result: EventResult): EventResult {
    options.onResult?.(result);
    return result;
  }

  async function processComment(event: CommentEvent): Promise<EventResult> {
    const now = clock();
    const rule = findRule(rules, event);
    let thread = null;
    try {
      thread = rule ? await store.getThread(event.userId, rule.id) : null;
    } catch (error) {
      return { outcome: 'error', event, error: { step: 'lookup', error } };
    }

    const decision = decideComment({ event, rule, thread, now, ownAccountIds, windows });
    if (decision.kind === 'ignore') {
      return { outcome: 'ignored', event, reason: decision.reason };
    }
    if (decision.kind !== 'private_reply') {
      throw new Error(`Unexpected decision ${decision.kind} for a comment`);
    }

    let claim;
    try {
      claim = await store.claimComment({
        userId: event.userId,
        ruleId: decision.rule.id,
        mediaId: event.mediaId,
        commentId: event.commentId,
        now,
        capWindowMs: windows.capWindowMs,
      });
    } catch (error) {
      return { outcome: 'error', event, error: { step: 'claim', error } };
    }
    if (claim.status !== 'claimed') {
      return { outcome: 'ignored', event, reason: claim.status };
    }

    try {
      await client.sendPrivateReply(event.commentId, decision.rule.dm);
    } catch (error) {
      return {
        outcome: 'error',
        event,
        error: await releaseAfter('private_reply', error, claim),
      };
    }

    const actions: SentAction[] = [
      { type: 'private_reply', ruleId: decision.rule.id, commentId: event.commentId },
    ];
    const warnings: StepError[] = [];
    if (decision.rule.commentReply) {
      try {
        await client.replyToComment(event.commentId, decision.rule.commentReply);
        actions.push({ type: 'comment_reply', ruleId: decision.rule.id, commentId: event.commentId });
      } catch (error) {
        // The DM went out; keep the claim so a retry does not DM twice.
        warnings.push({ step: 'comment_reply', error });
      }
    }
    return { outcome: 'sent', event, actions, warnings };
  }

  async function processMessage(event: MessageEvent): Promise<EventResult> {
    const now = clock();
    let thread;
    try {
      thread = await store.getLatestThread(event.userId);
    } catch (error) {
      return { outcome: 'error', event, error: { step: 'lookup', error } };
    }

    const decision = decideMessage({ event, thread, rules, now, ownAccountIds, windows });
    if (decision.kind === 'ignore') {
      return { outcome: 'ignored', event, reason: decision.reason };
    }
    if (decision.kind !== 'follow_up') {
      throw new Error(`Unexpected decision ${decision.kind} for a message`);
    }

    let claim;
    try {
      claim = await store.claimFollowUp({
        userId: event.userId,
        ruleId: decision.rule.id,
        index: decision.followUp.index,
        now,
      });
    } catch (error) {
      return { outcome: 'error', event, error: { step: 'claim', error } };
    }
    if (claim.status !== 'claimed') {
      return { outcome: 'ignored', event, reason: 'follow_up_already_sent' };
    }

    try {
      await client.sendMessage(event.userId, decision.followUp.dm);
    } catch (error) {
      return {
        outcome: 'error',
        event,
        error: await releaseAfter('follow_up', error, claim),
      };
    }
    return {
      outcome: 'sent',
      event,
      actions: [
        { type: 'follow_up', ruleId: decision.rule.id, userId: event.userId, index: decision.followUp.index },
      ],
      warnings: [],
    };
  }

  async function processEvent(event: WebhookEvent): Promise<EventResult> {
    let result: EventResult;
    try {
      result =
        event.kind === 'comment'
          ? await processComment(event)
          : await processMessage(event);
    } catch (error) {
      result = { outcome: 'error', event, error: { step: 'unexpected', error } };
    }
    return report(result);
  }

  function acceptWebhook(
    rawBody: string | Uint8Array,
    signatureHeader: string | null | undefined,
  ): AcceptedWebhook {
    if (!verifySignature(rawBody, signatureHeader, credentials.appSecret)) {
      return { status: 403, events: [] };
    }
    let body: unknown;
    try {
      body = JSON.parse(decodeBody(rawBody));
    } catch {
      return { status: 400, events: [] };
    }
    return { status: 200, events: parseWebhookBody(body) };
  }

  return {
    rules,
    handleVerify(query) {
      const mode = firstValue(query, 'hub.mode');
      const token = firstValue(query, 'hub.verify_token');
      const challenge = firstValue(query, 'hub.challenge');
      if (
        mode === 'subscribe' &&
        token !== undefined &&
        token === credentials.verifyToken &&
        challenge
      ) {
        return { status: 200, body: challenge };
      }
      return { status: 403, body: 'Forbidden' };
    },
    acceptWebhook,
    processEvent,
    async handleWebhook(rawBody, signatureHeader) {
      const accepted = acceptWebhook(rawBody, signatureHeader);
      const results: EventResult[] = [];
      for (const event of accepted.events) {
        results.push(await processEvent(event));
      }
      return { status: accepted.status, results };
    },
  };
}

/** Logs failed results to `console.error`. Default reporter of the HTTP adapters. */
export function logFailures(results: readonly EventResult[]): void {
  for (const result of results) {
    if (result.outcome === 'error') {
      console.error(`[comment2dm] ${result.error.step} failed`, result.error.error);
      if (result.error.releaseError !== undefined) {
        console.error('[comment2dm] releasing the claim also failed', result.error.releaseError);
      }
    } else if (result.outcome === 'sent') {
      for (const warning of result.warnings) {
        console.error(`[comment2dm] ${warning.step} failed`, warning.error);
      }
    }
  }
}
