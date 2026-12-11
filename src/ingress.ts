import type { CommentEvent, MessageEvent, WebhookEvent } from './types.js';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function idString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const text = nonEmptyString(value);
  return text ? text.trim() : null;
}

function recordValue(record: JsonRecord, key: string): JsonRecord | null {
  const value = record[key];
  return isRecord(value) ? value : null;
}

/** Meta sends `entry.time` in seconds; accept milliseconds too. */
function entryTimeMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value < 1e12 ? value * 1000 : value;
}

export function parseComment(
  value: unknown,
  accountId: string | null = null,
  receivedAtMs: number | null = null,
): CommentEvent | null {
  if (!isRecord(value) || value.is_echo === true) return null;
  const commentId = idString(value.id);
  const text = nonEmptyString(value.text);
  const from = recordValue(value, 'from');
  const userId = from ? idString(from.id) : null;
  const username = from ? nonEmptyString(from.username) : null;
  const media = recordValue(value, 'media');
  const mediaId = media ? idString(media.id) : null;

  if (!commentId || !text || !userId || !mediaId) return null;
  return {
    kind: 'comment',
    accountId,
    userId,
    mediaId,
    commentId,
    text,
    receivedAtMs,
    ...(username ? { username: username.trim() } : {}),
  };
}

export function parseInbound(
  value: unknown,
  accountId: string | null = null,
): MessageEvent | null {
  if (!isRecord(value) || value.is_echo === true) return null;
  const sender = recordValue(value, 'sender');
  const userId = sender ? idString(sender.id) : null;
  const message = recordValue(value, 'message');
  const quickReply = message ? recordValue(message, 'quick_reply') : null;
  const postback = recordValue(value, 'postback');
  const payload = quickReply
    ? nonEmptyString(quickReply.payload)
    : postback
      ? nonEmptyString(postback.payload)
      : null;
  const text = payload ?? (message ? nonEmptyString(message.text) : null);

  if (!userId || !text || message?.is_echo === true) return null;
  return { kind: 'message', accountId, userId, text };
}

function parseMessagingValues(
  values: unknown,
  accountId: string | null,
): MessageEvent[] {
  if (!Array.isArray(values)) return [];
  return values.flatMap((value) => {
    const event = parseInbound(value, accountId);
    return event ? [event] : [];
  });
}

/**
 * Turns a parsed webhook body into events. Unknown objects, fields and
 * malformed entries are skipped, never thrown on. Comments are read only from
 * `object: "instagram"`; Page feed comments are ignored.
 */
export function parseWebhookBody(body: unknown): WebhookEvent[] {
  if (!isRecord(body)) return [];
  if (body.object !== 'instagram' && body.object !== 'page') return [];
  if (!Array.isArray(body.entry)) return [];

  const object = body.object;

  return body.entry.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const accountId = idString(entry.id);
    const receivedAtMs = entryTimeMs(entry.time);
    const events: WebhookEvent[] = [];

    if (Array.isArray(entry.changes)) {
      for (const change of entry.changes) {
        if (!isRecord(change)) continue;
        if (object === 'instagram' && change.field === 'comments') {
          const event = parseComment(change.value, accountId, receivedAtMs);
          if (event) events.push(event);
        }
        if (
          change.field === 'messages' ||
          change.field === 'messaging_postbacks'
        ) {
          const value = isRecord(change.value) ? change.value : {};
          events.push(
            ...parseMessagingValues(
              value.messaging ?? value.messages ?? value.messaging_postbacks,
              accountId,
            ),
          );
        }
      }
    }

    events.push(...parseMessagingValues(entry.messaging, accountId));
    return events;
  });
}
