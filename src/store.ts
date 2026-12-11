import type { Thread } from './types.js';

export type CommentClaim =
  | { status: 'claimed'; release(): Promise<void> }
  | { status: 'duplicate_comment' }
  | { status: 'within_cap' };

export type FollowUpClaim =
  | { status: 'claimed'; release(): Promise<void> }
  | { status: 'already_sent' };

/**
 * Persistence for dedupe, the per-user cap and follow-up state.
 *
 * `claimComment` and `claimFollowUp` must be atomic: two webhook deliveries of
 * the same comment racing each other must produce one `claimed`. A SQL
 * implementation would use a unique key on the comment id plus a row lock on
 * (userId, ruleId). `release()` undoes a claim after the Graph call failed, so
 * a retry can send again.
 */
export interface ThreadStore {
  getThread(userId: string, ruleId: string): Promise<Thread | null>;
  /** The user's thread with the most recent `lastSentAt`. */
  getLatestThread(userId: string): Promise<Thread | null>;
  claimComment(input: {
    userId: string;
    ruleId: string;
    mediaId: string;
    commentId: string;
    now: Date;
    capWindowMs: number;
  }): Promise<CommentClaim>;
  claimFollowUp(input: {
    userId: string;
    ruleId: string;
    index: number;
    now: Date;
  }): Promise<FollowUpClaim>;
}

function copyThread(thread: Thread): Thread {
  return { ...thread, sentFollowUps: [...thread.sentFollowUps] };
}

/**
 * Single-process store for development, tests and one-instance deployments.
 * State is lost on restart and is not shared between instances; use a
 * database-backed `ThreadStore` in production.
 */
export class InMemoryThreadStore implements ThreadStore {
  private readonly threads = new Map<string, Thread>();
  private readonly seenComments = new Set<string>();

  private key(userId: string, ruleId: string): string {
    return `${userId}\u0000${ruleId}`;
  }

  async getThread(userId: string, ruleId: string): Promise<Thread | null> {
    const thread = this.threads.get(this.key(userId, ruleId));
    return thread ? copyThread(thread) : null;
  }

  async getLatestThread(userId: string): Promise<Thread | null> {
    let latest: Thread | null = null;
    for (const thread of this.threads.values()) {
      if (thread.userId !== userId) continue;
      if (!latest || thread.lastSentAt.getTime() > latest.lastSentAt.getTime()) {
        latest = thread;
      }
    }
    return latest ? copyThread(latest) : null;
  }

  async claimComment(input: {
    userId: string;
    ruleId: string;
    mediaId: string;
    commentId: string;
    now: Date;
    capWindowMs: number;
  }): Promise<CommentClaim> {
    if (this.seenComments.has(input.commentId)) {
      return { status: 'duplicate_comment' };
    }
    const key = this.key(input.userId, input.ruleId);
    const previous = this.threads.get(key);
    if (
      previous &&
      input.now.getTime() - previous.initialDmAt.getTime() < input.capWindowMs
    ) {
      return { status: 'within_cap' };
    }

    this.seenComments.add(input.commentId);
    const claimed: Thread = {
      userId: input.userId,
      ruleId: input.ruleId,
      mediaId: input.mediaId,
      commentId: input.commentId,
      initialDmAt: input.now,
      lastSentAt: input.now,
      sentFollowUps: [],
    };
    this.threads.set(key, claimed);

    let released = false;
    return {
      status: 'claimed',
      release: async () => {
        if (released) return;
        released = true;
        this.seenComments.delete(input.commentId);
        if (this.threads.get(key) !== claimed) return;
        if (previous) this.threads.set(key, previous);
        else this.threads.delete(key);
      },
    };
  }

  async claimFollowUp(input: {
    userId: string;
    ruleId: string;
    index: number;
    now: Date;
  }): Promise<FollowUpClaim> {
    const key = this.key(input.userId, input.ruleId);
    const current = this.threads.get(key);
    if (!current || current.sentFollowUps.includes(input.index)) {
      return { status: 'already_sent' };
    }
    const claimed: Thread = {
      ...current,
      lastSentAt: input.now,
      sentFollowUps: [...current.sentFollowUps, input.index],
    };
    this.threads.set(key, claimed);

    let released = false;
    return {
      status: 'claimed',
      release: async () => {
        if (released) return;
        released = true;
        const now = this.threads.get(key);
        if (!now) return;
        this.threads.set(key, {
          ...now,
          lastSentAt:
            now === claimed ? current.lastSentAt : now.lastSentAt,
          sentFollowUps: now.sentFollowUps.filter((i) => i !== input.index),
        });
      },
    };
  }
}
