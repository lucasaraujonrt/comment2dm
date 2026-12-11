import { describe, expect, it } from 'vitest';
import { DAY_MS, decideComment, decideMessage, findRule } from '../src/decide.js';
import { compileRules } from '../src/rules.js';
import type { CommentEvent, MessageEvent, Thread } from '../src/types.js';
import { ACCOUNT_ID, NOW, PAGE_ID } from './helpers.js';

const rules = compileRules([
  {
    id: 'guide',
    triggers: ['guide'],
    dm: { text: 'Want it?', buttons: [{ title: 'Yes', payload: 'YES' }] },
    followUps: [
      { triggers: ['YES'], dm: { text: 'Here it is' } },
      { triggers: ['price'], match: 'contains', dm: { text: 'It is free' } },
    ],
  },
  { id: 'reel', triggers: ['link'], match: 'contains', mediaIds: ['media-reel'], dm: { text: 'Link' } },
]);
const own = new Set([PAGE_ID]);

function comment(overrides: Partial<CommentEvent> = {}): CommentEvent {
  return {
    kind: 'comment',
    accountId: ACCOUNT_ID,
    userId: 'igsid-1',
    mediaId: 'media-1',
    commentId: 'comment-1',
    text: 'guide',
    receivedAtMs: NOW.getTime(),
    ...overrides,
  };
}

function message(text: string): MessageEvent {
  return { kind: 'message', accountId: ACCOUNT_ID, userId: 'igsid-1', text };
}

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    userId: 'igsid-1',
    ruleId: 'guide',
    mediaId: 'media-1',
    commentId: 'comment-0',
    initialDmAt: new Date(NOW.getTime() - 2 * DAY_MS),
    lastSentAt: new Date(NOW.getTime() - 60_000),
    sentFollowUps: [],
    ...overrides,
  };
}

function decide(event: CommentEvent, existing: Thread | null = null) {
  return decideComment({ event, rule: findRule(rules, event), thread: existing, now: NOW, ownAccountIds: own });
}

describe('decideComment', () => {
  it('opens a private reply for a matching comment', () => {
    expect(decide(comment())).toMatchObject({ kind: 'private_reply', rule: { id: 'guide' } });
  });

  it('ignores comments from the account itself', () => {
    expect(decide(comment({ userId: ACCOUNT_ID }))).toEqual({ kind: 'ignore', reason: 'own_account' });
    expect(decide(comment({ userId: PAGE_ID }))).toEqual({ kind: 'ignore', reason: 'own_account' });
  });

  it('ignores comments without a matching rule', () => {
    expect(decide(comment({ text: 'nice post' }))).toEqual({ kind: 'ignore', reason: 'no_matching_rule' });
  });

  it('respects the media allowlist', () => {
    expect(decide(comment({ text: 'link please' }))).toEqual({ kind: 'ignore', reason: 'no_matching_rule' });
    expect(decide(comment({ text: 'link please', mediaId: 'media-reel' }))).toMatchObject({
      kind: 'private_reply',
      rule: { id: 'reel' },
    });
  });

  it('refuses private replies older than 7 days', () => {
    const old = NOW.getTime() - 7 * DAY_MS - 1;
    expect(decide(comment({ receivedAtMs: old }))).toEqual({
      kind: 'ignore',
      reason: 'private_reply_window_expired',
    });
    expect(decide(comment({ receivedAtMs: NOW.getTime() - 7 * DAY_MS }))).toMatchObject({
      kind: 'private_reply',
    });
    expect(decide(comment({ receivedAtMs: null }))).toMatchObject({ kind: 'private_reply' });
  });

  it('dedupes the same comment', () => {
    expect(decide(comment(), thread({ commentId: 'comment-1' }))).toEqual({
      kind: 'ignore',
      reason: 'duplicate_comment',
    });
  });

  it('caps one private reply per user and rule per 24h', () => {
    const recent = thread({ initialDmAt: new Date(NOW.getTime() - DAY_MS + 1) });
    expect(decide(comment(), recent)).toEqual({ kind: 'ignore', reason: 'within_cap' });
    const expired = thread({ initialDmAt: new Date(NOW.getTime() - DAY_MS) });
    expect(decide(comment(), expired)).toMatchObject({ kind: 'private_reply' });
  });
});

describe('decideMessage', () => {
  function decideMsg(text: string, existing: Thread | null) {
    return decideMessage({ event: message(text), thread: existing, rules, now: NOW, ownAccountIds: own });
  }

  it('sends the matching follow-up', () => {
    expect(decideMsg('YES', thread())).toMatchObject({ kind: 'follow_up', followUp: { index: 0 } });
    expect(decideMsg('what is the price?', thread())).toMatchObject({ kind: 'follow_up', followUp: { index: 1 } });
  });

  it('sends each follow-up once per thread', () => {
    expect(decideMsg('yes', thread({ sentFollowUps: [0] }))).toEqual({
      kind: 'ignore',
      reason: 'follow_up_already_sent',
    });
  });

  it('ignores users without a thread', () => {
    expect(decideMsg('yes', null)).toEqual({ kind: 'ignore', reason: 'no_thread' });
  });

  it('ignores replies after the follow-up window', () => {
    expect(decideMsg('yes', thread({ lastSentAt: new Date(NOW.getTime() - DAY_MS - 1) }))).toEqual({
      kind: 'ignore',
      reason: 'follow_up_window_expired',
    });
  });

  it('ignores replies that match no follow-up', () => {
    expect(decideMsg('thanks', thread())).toEqual({ kind: 'ignore', reason: 'no_matching_follow_up' });
  });

  it('ignores threads whose rule was removed', () => {
    expect(decideMsg('yes', thread({ ruleId: 'gone' }))).toEqual({ kind: 'ignore', reason: 'rule_removed' });
  });

  it('ignores its own echoes', () => {
    expect(
      decideMessage({
        event: { ...message('yes'), userId: ACCOUNT_ID },
        thread: thread(),
        rules,
        now: NOW,
        ownAccountIds: own,
      }),
    ).toEqual({ kind: 'ignore', reason: 'own_account' });
  });
});
