import { matchesAny } from './normalize.js';
import type {
  CommentEvent,
  CompiledFollowUp,
  CompiledRule,
  MessageEvent,
  Thread,
} from './types.js';

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** Meta only accepts a private reply within 7 days of the comment. */
export const PRIVATE_REPLY_WINDOW_MS = 7 * DAY_MS;

export type Windows = {
  /** One private reply per user and rule inside this window. Default 24h. */
  capWindowMs: number;
  /** Follow-ups only answer replies that arrive this soon after our last DM. Default 24h. */
  followUpWindowMs: number;
  /** Default 7 days, Meta's limit for private replies. */
  privateReplyWindowMs: number;
};

export const DEFAULT_WINDOWS: Windows = {
  capWindowMs: DAY_MS,
  followUpWindowMs: DAY_MS,
  privateReplyWindowMs: PRIVATE_REPLY_WINDOW_MS,
};

/** Every reason an event can be ignored. Documented in docs/api.md. */
export const IGNORE_REASONS = [
  'own_account',
  'no_matching_rule',
  'private_reply_window_expired',
  'duplicate_comment',
  'within_cap',
  'no_thread',
  'follow_up_window_expired',
  'rule_removed',
  'no_matching_follow_up',
  'follow_up_already_sent',
] as const;

export type IgnoreReason = (typeof IGNORE_REASONS)[number];

export type Decision =
  | { kind: 'ignore'; reason: IgnoreReason }
  | { kind: 'private_reply'; rule: CompiledRule }
  | { kind: 'follow_up'; rule: CompiledRule; followUp: CompiledFollowUp };

function isOwnAccount(
  event: CommentEvent | MessageEvent,
  ownAccountIds: ReadonlySet<string>,
): boolean {
  return (
    ownAccountIds.has(event.userId) ||
    (event.accountId != null && event.userId === event.accountId)
  );
}

/** First rule whose triggers match the comment and whose media filter allows it. */
export function findRule(
  rules: readonly CompiledRule[],
  event: CommentEvent,
): CompiledRule | null {
  return (
    rules.find(
      (rule) =>
        (rule.mediaIds === null || rule.mediaIds.includes(event.mediaId)) &&
        matchesAny(event.text, rule.triggers, rule.match),
    ) ?? null
  );
}

/**
 * Pure decision for a comment. `thread` is the stored thread for the same
 * user and the matched rule (look it up with `findRule` first). The store
 * re-checks dedupe and cap atomically when claiming.
 */
export function decideComment(input: {
  event: CommentEvent;
  rule: CompiledRule | null;
  thread: Thread | null;
  now: Date;
  ownAccountIds: ReadonlySet<string>;
  windows?: Windows;
}): Decision {
  const { event, rule, thread, now } = input;
  const windows = input.windows ?? DEFAULT_WINDOWS;

  if (isOwnAccount(event, input.ownAccountIds)) {
    return { kind: 'ignore', reason: 'own_account' };
  }
  if (!rule) return { kind: 'ignore', reason: 'no_matching_rule' };
  if (
    event.receivedAtMs != null &&
    now.getTime() - event.receivedAtMs > windows.privateReplyWindowMs
  ) {
    return { kind: 'ignore', reason: 'private_reply_window_expired' };
  }
  if (thread?.commentId === event.commentId) {
    return { kind: 'ignore', reason: 'duplicate_comment' };
  }
  if (
    thread &&
    now.getTime() - thread.initialDmAt.getTime() < windows.capWindowMs
  ) {
    return { kind: 'ignore', reason: 'within_cap' };
  }
  return { kind: 'private_reply', rule };
}

/**
 * Pure decision for a DM reply. `thread` is the user's most recent thread.
 * A reply can trigger each follow-up of the thread's rule at most once.
 */
export function decideMessage(input: {
  event: MessageEvent;
  thread: Thread | null;
  rules: readonly CompiledRule[];
  now: Date;
  ownAccountIds: ReadonlySet<string>;
  windows?: Windows;
}): Decision {
  const { event, thread, now } = input;
  const windows = input.windows ?? DEFAULT_WINDOWS;

  if (isOwnAccount(event, input.ownAccountIds)) {
    return { kind: 'ignore', reason: 'own_account' };
  }
  if (!thread) return { kind: 'ignore', reason: 'no_thread' };
  if (now.getTime() - thread.lastSentAt.getTime() > windows.followUpWindowMs) {
    return { kind: 'ignore', reason: 'follow_up_window_expired' };
  }
  const rule = input.rules.find((candidate) => candidate.id === thread.ruleId);
  if (!rule) return { kind: 'ignore', reason: 'rule_removed' };

  const matching = rule.followUps.filter((followUp) =>
    matchesAny(event.text, followUp.triggers, followUp.match),
  );
  if (matching.length === 0) {
    return { kind: 'ignore', reason: 'no_matching_follow_up' };
  }
  const next = matching.find(
    (followUp) => !thread.sentFollowUps.includes(followUp.index),
  );
  if (!next) return { kind: 'ignore', reason: 'follow_up_already_sent' };
  return { kind: 'follow_up', rule, followUp: next };
}
