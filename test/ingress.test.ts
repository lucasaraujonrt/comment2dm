import { describe, expect, it } from 'vitest';
import { parseWebhookBody } from '../src/ingress.js';
import { ACCOUNT_ID, NOW, NOW_SECONDS, PAGE_ID, commentPayload, messagePayload } from './helpers.js';

describe('parseWebhookBody', () => {
  it('maps an Instagram comments change to a comment event', () => {
    expect(parseWebhookBody(commentPayload())).toEqual([
      {
        kind: 'comment',
        accountId: ACCOUNT_ID,
        userId: 'igsid-1',
        mediaId: 'media-1',
        commentId: 'comment-1',
        text: 'GUIDE',
        receivedAtMs: NOW.getTime(),
      },
    ]);
  });

  it('keeps the username when Meta sends one, trimmed', () => {
    const [event] = parseWebhookBody(commentPayload({ username: ' some.user ' }));
    expect(event).toMatchObject({ kind: 'comment', username: 'some.user' });
  });

  it('reads entry.time in seconds or milliseconds', () => {
    const seconds = parseWebhookBody(commentPayload({ time: NOW_SECONDS }));
    const millis = parseWebhookBody(commentPayload({ time: NOW.getTime() }));
    expect(seconds[0]).toMatchObject({ receivedAtMs: NOW.getTime() });
    expect(millis[0]).toMatchObject({ receivedAtMs: NOW.getTime() });
  });

  it('produces JSON-safe events', () => {
    const events = parseWebhookBody(commentPayload());
    expect(JSON.parse(JSON.stringify(events))).toEqual(events);
  });

  it('maps messaging replies to message events', () => {
    expect(parseWebhookBody(messagePayload())).toEqual([
      { kind: 'message', accountId: ACCOUNT_ID, userId: 'igsid-1', text: 'Yes' },
    ]);
  });

  it('maps Page-object payloads to message events', () => {
    expect(
      parseWebhookBody({
        object: 'page',
        entry: [
          {
            id: PAGE_ID,
            time: NOW_SECONDS,
            messaging: [
              {
                sender: { id: 'igsid-1' },
                recipient: { id: PAGE_ID },
                timestamp: 1,
                message: { mid: 'm-page', text: 'Yes' },
              },
            ],
          },
        ],
      }),
    ).toEqual([{ kind: 'message', accountId: PAGE_ID, userId: 'igsid-1', text: 'Yes' }]);
  });

  it('ignores Page feed comments', () => {
    expect(
      parseWebhookBody({ ...commentPayload(), object: 'page' }),
    ).toEqual([]);
  });

  it('uses the quick-reply payload instead of the visible text', () => {
    expect(
      parseWebhookBody(messagePayload({ text: 'Not yet', quickReplyPayload: 'NOT_YET' })),
    ).toMatchObject([{ kind: 'message', text: 'NOT_YET' }]);
  });

  it('supports messaging_postbacks inside a change', () => {
    expect(
      parseWebhookBody({
        object: 'instagram',
        entry: [
          {
            changes: [
              {
                field: 'messaging_postbacks',
                value: {
                  messaging: [{ sender: { id: 'igsid-1' }, postback: { payload: 'YES' } }],
                },
              },
            ],
          },
        ],
      }),
    ).toEqual([{ kind: 'message', accountId: null, userId: 'igsid-1', text: 'YES' }]);
  });

  it.each([
    undefined,
    null,
    {},
    { object: 'whatsapp' },
    { object: 'instagram', entry: [{ changes: [{ field: 'likes' }] }] },
    { object: 'instagram', entry: [{ changes: [{ field: 'comments', value: { id: 'c' } }] }] },
  ])('ignores unknown or malformed payloads (%#)', (body) => {
    expect(parseWebhookBody(body)).toEqual([]);
  });

  it('drops echo messages', () => {
    const payload = messagePayload();
    const entry = payload.entry[0]!;
    expect(
      parseWebhookBody({
        ...payload,
        entry: [{ ...entry, messaging: [{ ...entry.messaging[0]!, is_echo: true }] }],
      }),
    ).toEqual([]);
    expect(
      parseWebhookBody({
        ...payload,
        entry: [
          {
            ...entry,
            messaging: [
              { ...entry.messaging[0]!, message: { text: 'hi', is_echo: true } },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });
});
