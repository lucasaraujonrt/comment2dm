import { describe, expect, it, vi } from 'vitest';
import { createComment2dm, type Comment2dmOptions, type EventResult } from '../src/comment2dm.js';
import { Comment2dmConfigError } from '../src/config.js';
import { DAY_MS } from '../src/decide.js';
import { parseWebhookBody } from '../src/ingress.js';
import { RuleValidationError } from '../src/rules.js';
import { InMemoryThreadStore, type ThreadStore } from '../src/store.js';
import type { Rule } from '../src/types.js';
import {
  ACCOUNT_ID,
  APP_SECRET,
  FakeClient,
  NOW,
  PAGE_ID,
  PAGE_TOKEN,
  VERIFY_TOKEN,
  commentPayload,
  messagePayload,
  sign,
} from './helpers.js';

const rules: Rule[] = [
  {
    id: 'guide',
    triggers: ['guide'],
    match: 'contains',
    commentReply: 'Check your DMs!',
    dm: { text: 'Want the guide?', buttons: [{ title: 'Yes', payload: 'YES' }] },
    followUps: [{ triggers: ['YES'], dm: { text: 'Here it is: https://example.com/guide' } }],
  },
];

function setup(overrides: Partial<Comment2dmOptions> = {}) {
  const client = new FakeClient();
  let now = NOW;
  const results: EventResult[] = [];
  const bot = createComment2dm({
    appSecret: APP_SECRET,
    verifyToken: VERIFY_TOKEN,
    pageId: PAGE_ID,
    pageToken: PAGE_TOKEN,
    rules,
    client,
    clock: () => now,
    onResult: (result) => results.push(result),
    ...overrides,
  });
  return {
    bot,
    client,
    results,
    setNow(date: Date) {
      now = date;
    },
    post(payload: unknown) {
      const body = JSON.stringify(payload);
      return bot.handleWebhook(body, sign(body));
    },
  };
}

describe('createComment2dm', () => {
  it('validates credentials and rules up front', () => {
    expect(() => setup({ pageToken: ' ' })).toThrow(Comment2dmConfigError);
    expect(() => setup({ rules: [{ triggers: [], dm: { text: 'x' } }] })).toThrow(RuleValidationError);
  });

  describe('handleVerify', () => {
    it('echoes the challenge for the right token', () => {
      const { bot } = setup();
      expect(
        bot.handleVerify({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '12345' }),
      ).toEqual({ status: 200, body: '12345' });
      expect(
        bot.handleVerify(
          new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': 'abc' }),
        ),
      ).toEqual({ status: 200, body: 'abc' });
    });

    it.each([
      { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' },
      { 'hub.mode': 'unsubscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '1' },
      { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN },
      {},
    ])('returns 403 otherwise (%j)', (query) => {
      expect(setup().bot.handleVerify(query)).toEqual({ status: 403, body: 'Forbidden' });
    });
  });

  describe('handleWebhook', () => {
    it('rejects a bad signature with 403 and sends nothing', async () => {
      const { bot, client } = setup();
      const body = JSON.stringify(commentPayload());
      expect(await bot.handleWebhook(body, sign(body, 'other'))).toEqual({ status: 403, results: [] });
      expect(await bot.handleWebhook(body, undefined)).toEqual({ status: 403, results: [] });
      expect(client.sent).toEqual([]);
    });

    it('rejects invalid JSON with 400', async () => {
      const { bot } = setup();
      expect(await bot.handleWebhook('not json', sign('not json'))).toEqual({ status: 400, results: [] });
    });

    it('sends the private reply and the public comment reply', async () => {
      const { post, client, results } = setup();
      const handled = await post(commentPayload({ text: 'Send me the GUIDE please' }));

      expect(handled.status).toBe(200);
      expect(client.sent).toEqual([
        {
          type: 'private_reply',
          commentId: 'comment-1',
          message: { text: 'Want the guide?', buttons: [{ title: 'Yes', payload: 'YES' }] },
        },
        { type: 'comment_reply', commentId: 'comment-1', text: 'Check your DMs!' },
      ]);
      expect(handled.results).toEqual([
        expect.objectContaining({
          outcome: 'sent',
          actions: [
            { type: 'private_reply', ruleId: 'guide', commentId: 'comment-1' },
            { type: 'comment_reply', ruleId: 'guide', commentId: 'comment-1' },
          ],
          warnings: [],
        }),
      ]);
      expect(results).toEqual(handled.results);
    });

    it('runs the follow-up when the user taps the button', async () => {
      const { post, client, setNow } = setup();
      await post(commentPayload());
      setNow(new Date(NOW.getTime() + 60_000));
      const handled = await post(messagePayload({ text: 'Yes', quickReplyPayload: 'YES' }));

      expect(handled.results[0]).toMatchObject({
        outcome: 'sent',
        actions: [{ type: 'follow_up', ruleId: 'guide', userId: 'igsid-1', index: 0 }],
      });
      expect(client.sent.at(-1)).toEqual({
        type: 'message',
        userId: 'igsid-1',
        message: { text: 'Here it is: https://example.com/guide' },
      });

      const again = await post(messagePayload({ quickReplyPayload: 'YES' }));
      expect(again.results[0]).toMatchObject({ outcome: 'ignored', reason: 'follow_up_already_sent' });
    });

    it('dedupes a redelivered comment', async () => {
      const { post, client } = setup();
      await post(commentPayload());
      const again = await post(commentPayload());
      expect(again.results[0]).toMatchObject({ outcome: 'ignored', reason: 'duplicate_comment' });
      expect(client.sent.filter((s) => s.type === 'private_reply')).toHaveLength(1);
    });

    it('caps one DM per user and rule per 24h, then allows another', async () => {
      const { post, client, setNow } = setup();
      await post(commentPayload({ commentId: 'comment-1' }));
      setNow(new Date(NOW.getTime() + DAY_MS - 1));
      const capped = await post(commentPayload({ commentId: 'comment-2' }));
      expect(capped.results[0]).toMatchObject({ outcome: 'ignored', reason: 'within_cap' });
      setNow(new Date(NOW.getTime() + DAY_MS));
      const reopened = await post(commentPayload({ commentId: 'comment-3', time: Math.floor((NOW.getTime() + DAY_MS) / 1000) }));
      expect(reopened.results[0]).toMatchObject({ outcome: 'sent' });
      expect(client.sent.filter((s) => s.type === 'private_reply')).toHaveLength(2);
    });

    it('ignores comments by the account itself', async () => {
      const { post, client } = setup();
      const handled = await post(commentPayload({ userId: ACCOUNT_ID }));
      expect(handled.results[0]).toMatchObject({ outcome: 'ignored', reason: 'own_account' });
      expect(client.sent).toEqual([]);
    });

    it('does not DM for notifications older than the 7-day private reply window', async () => {
      const { post, client } = setup();
      const old = Math.floor((NOW.getTime() - 8 * DAY_MS) / 1000);
      const handled = await post(commentPayload({ time: old }));
      expect(handled.results[0]).toMatchObject({ outcome: 'ignored', reason: 'private_reply_window_expired' });
      expect(client.sent).toEqual([]);
    });

    it('reports a Graph failure, releases the claim, and lets a retry send', async () => {
      const { post, client } = setup();
      client.failPrivateReply = new Error('graph down');
      const failed = await post(commentPayload());
      expect(failed.status).toBe(200);
      expect(failed.results[0]).toMatchObject({
        outcome: 'error',
        error: { step: 'private_reply', error: new Error('graph down') },
      });
      expect(failed.results[0]).not.toHaveProperty('error.releaseError');

      client.failPrivateReply = null;
      const retried = await post(commentPayload());
      expect(retried.results[0]).toMatchObject({ outcome: 'sent' });
    });

    it('keeps the Graph error when releasing the claim also fails', async () => {
      const store: ThreadStore = new InMemoryThreadStore();
      const claimComment = store.claimComment.bind(store);
      store.claimComment = async (input) => {
        const claim = await claimComment(input);
        return claim.status === 'claimed'
          ? { status: 'claimed', release: () => Promise.reject(new Error('db down')) }
          : claim;
      };
      const { post, client } = setup({ store });
      client.failPrivateReply = new Error('graph down');
      const failed = await post(commentPayload());
      expect(failed.results[0]).toMatchObject({
        outcome: 'error',
        error: { step: 'private_reply', error: new Error('graph down'), releaseError: new Error('db down') },
      });
    });

    it('returns a warning, not a second DM, when the public comment reply fails', async () => {
      const { post, client } = setup();
      client.failCommentReply = new Error('reply failed');
      const handled = await post(commentPayload());
      expect(handled.results[0]).toMatchObject({
        outcome: 'sent',
        actions: [{ type: 'private_reply' }],
        warnings: [{ step: 'comment_reply', error: new Error('reply failed') }],
      });
      client.failCommentReply = null;
      const again = await post(commentPayload());
      expect(again.results[0]).toMatchObject({ outcome: 'ignored', reason: 'duplicate_comment' });
    });

    it('reports store failures instead of throwing', async () => {
      const store: ThreadStore = new InMemoryThreadStore();
      store.getThread = () => Promise.reject(new Error('db down'));
      const { post } = setup({ store });
      const handled = await post(commentPayload());
      expect(handled.results[0]).toMatchObject({ outcome: 'error', error: { step: 'lookup' } });
    });

    it('releases a failed follow-up so a retry can send it', async () => {
      const { post, client, setNow } = setup();
      await post(commentPayload());
      setNow(new Date(NOW.getTime() + 1000));
      client.failMessage = new Error('graph down');
      const failed = await post(messagePayload({ quickReplyPayload: 'YES' }));
      expect(failed.results[0]).toMatchObject({ outcome: 'error', error: { step: 'follow_up' } });
      client.failMessage = null;
      const retried = await post(messagePayload({ quickReplyPayload: 'YES' }));
      expect(retried.results[0]).toMatchObject({ outcome: 'sent' });
    });
  });

  describe('acceptWebhook + processEvent (queue pattern)', () => {
    it('processes events that went through JSON serialization', async () => {
      const { bot, client } = setup();
      const body = JSON.stringify(commentPayload());
      const accepted = bot.acceptWebhook(body, sign(body));
      expect(accepted.status).toBe(200);
      expect(client.sent).toEqual([]);

      const queued = JSON.parse(JSON.stringify(accepted.events));
      const result = await bot.processEvent(queued[0]);
      expect(result).toMatchObject({ outcome: 'sent' });
    });

    it('sends once when the same comment is processed concurrently', async () => {
      const { bot, client } = setup();
      const [event] = parseWebhookBody(commentPayload());
      const results = await Promise.all([bot.processEvent(event!), bot.processEvent(event!)]);
      expect(results.map((r) => r.outcome).sort()).toEqual(['ignored', 'sent']);
      expect(client.sent.filter((s) => s.type === 'private_reply')).toHaveLength(1);
    });

    it('accepts byte bodies', () => {
      const { bot } = setup();
      const body = JSON.stringify(commentPayload());
      expect(bot.acceptWebhook(new TextEncoder().encode(body), sign(body)).events).toHaveLength(1);
    });
  });

  it('uses the Graph client by default', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const bot = createComment2dm({
        appSecret: APP_SECRET,
        verifyToken: VERIFY_TOKEN,
        pageId: PAGE_ID,
        pageToken: PAGE_TOKEN,
        rules: [{ triggers: ['guide'], dm: { text: 'Hi' } }],
        clock: () => NOW,
      });
      const body = JSON.stringify(commentPayload());
      await bot.handleWebhook(body, sign(body));
      expect(fetchMock.mock.calls[0]![0]).toBe(`https://graph.facebook.com/v27.0/${PAGE_ID}/messages`);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
