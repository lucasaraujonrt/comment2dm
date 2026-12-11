import { createHmac } from 'node:crypto';
import type { MessagingClient } from '../src/graph-client.js';
import type { Message } from '../src/types.js';

export const APP_SECRET = 'test-app-secret';
export const VERIFY_TOKEN = 'test-verify-token';
export const PAGE_ID = '100000000000001';
export const ACCOUNT_ID = '900000000000001';
export const PAGE_TOKEN = 'test-page-token';
export const NOW = new Date('2026-06-01T12:00:00.000Z');
export const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);

export function sign(body: string, secret = APP_SECRET): string {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

export function commentPayload(input: {
  commentId?: string;
  text?: string;
  userId?: string;
  username?: string;
  mediaId?: string;
  time?: number;
} = {}) {
  return {
    object: 'instagram',
    entry: [
      {
        id: ACCOUNT_ID,
        time: input.time ?? NOW_SECONDS,
        changes: [
          {
            field: 'comments',
            value: {
              id: input.commentId ?? 'comment-1',
              text: input.text ?? 'GUIDE',
              from: {
                id: input.userId ?? 'igsid-1',
                ...(input.username ? { username: input.username } : {}),
              },
              media: { id: input.mediaId ?? 'media-1' },
            },
          },
        ],
      },
    ],
  };
}

export function messagePayload(input: {
  userId?: string;
  text?: string;
  quickReplyPayload?: string;
} = {}) {
  return {
    object: 'instagram',
    entry: [
      {
        id: ACCOUNT_ID,
        time: NOW_SECONDS,
        messaging: [
          {
            sender: { id: input.userId ?? 'igsid-1' },
            recipient: { id: ACCOUNT_ID },
            timestamp: NOW.getTime(),
            message: {
              mid: 'mid-1',
              text: input.text ?? 'Yes',
              ...(input.quickReplyPayload
                ? { quick_reply: { payload: input.quickReplyPayload } }
                : {}),
            },
          },
        ],
      },
    ],
  };
}

export type Sent =
  | { type: 'private_reply'; commentId: string; message: Message }
  | { type: 'message'; userId: string; message: Message }
  | { type: 'comment_reply'; commentId: string; text: string };

export class FakeClient implements MessagingClient {
  readonly sent: Sent[] = [];
  failPrivateReply: unknown = null;
  failMessage: unknown = null;
  failCommentReply: unknown = null;

  async sendPrivateReply(commentId: string, message: Message): Promise<void> {
    if (this.failPrivateReply) throw this.failPrivateReply;
    this.sent.push({ type: 'private_reply', commentId, message });
  }

  async sendMessage(userId: string, message: Message): Promise<void> {
    if (this.failMessage) throw this.failMessage;
    this.sent.push({ type: 'message', userId, message });
  }

  async replyToComment(commentId: string, text: string): Promise<void> {
    if (this.failCommentReply) throw this.failCommentReply;
    this.sent.push({ type: 'comment_reply', commentId, text });
  }
}
