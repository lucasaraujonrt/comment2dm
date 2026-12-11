import { describe, expect, it } from 'vitest';
import { DAY_MS } from '../src/decide.js';
import { InMemoryThreadStore } from '../src/store.js';
import { NOW } from './helpers.js';

const base = {
  userId: 'igsid-1',
  ruleId: 'guide',
  mediaId: 'media-1',
  commentId: 'comment-1',
  now: NOW,
  capWindowMs: DAY_MS,
};

describe('InMemoryThreadStore', () => {
  it('claims a new comment and stores the thread', async () => {
    const store = new InMemoryThreadStore();
    expect((await store.claimComment(base)).status).toBe('claimed');
    expect(await store.getThread('igsid-1', 'guide')).toEqual({
      userId: 'igsid-1',
      ruleId: 'guide',
      mediaId: 'media-1',
      commentId: 'comment-1',
      initialDmAt: NOW,
      lastSentAt: NOW,
      sentFollowUps: [],
    });
  });

  it('dedupes a comment id even across rules', async () => {
    const store = new InMemoryThreadStore();
    await store.claimComment(base);
    expect((await store.claimComment({ ...base, ruleId: 'other' })).status).toBe('duplicate_comment');
  });

  it('gives one claim to concurrent deliveries', async () => {
    const store = new InMemoryThreadStore();
    const results = await Promise.all([store.claimComment(base), store.claimComment(base)]);
    expect(results.map((r) => r.status).sort()).toEqual(['claimed', 'duplicate_comment']);
  });

  it('gives one claim to concurrent different comments for the same user and rule', async () => {
    const store = new InMemoryThreadStore();
    const results = await Promise.all([
      store.claimComment(base),
      store.claimComment({ ...base, commentId: 'comment-2' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['claimed', 'within_cap']);
  });

  it('release does not clobber a newer claim', async () => {
    const store = new InMemoryThreadStore();
    const first = await store.claimComment(base);
    if (first.status !== 'claimed') throw new Error('expected claim');
    const later = { ...base, commentId: 'comment-2', now: new Date(NOW.getTime() + 2 * DAY_MS) };
    await store.claimComment(later);
    await first.release();
    expect((await store.getThread('igsid-1', 'guide'))?.commentId).toBe('comment-2');
  });

  it('caps a second comment inside the window and reopens after it', async () => {
    const store = new InMemoryThreadStore();
    await store.claimComment(base);
    const soon = { ...base, commentId: 'comment-2', now: new Date(NOW.getTime() + DAY_MS - 1) };
    expect((await store.claimComment(soon)).status).toBe('within_cap');
    const later = { ...base, commentId: 'comment-3', now: new Date(NOW.getTime() + DAY_MS) };
    expect((await store.claimComment(later)).status).toBe('claimed');
    expect((await store.getThread('igsid-1', 'guide'))?.commentId).toBe('comment-3');
  });

  it('release restores the previous state so a retry can claim again', async () => {
    const store = new InMemoryThreadStore();
    await store.claimComment(base);
    const later = { ...base, commentId: 'comment-2', now: new Date(NOW.getTime() + 2 * DAY_MS) };
    const claim = await store.claimComment(later);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await claim.release();
    expect((await store.getThread('igsid-1', 'guide'))?.commentId).toBe('comment-1');
    expect((await store.claimComment(later)).status).toBe('claimed');
  });

  it('release of a first claim removes the thread', async () => {
    const store = new InMemoryThreadStore();
    const claim = await store.claimComment(base);
    if (claim.status !== 'claimed') throw new Error('expected claim');
    await claim.release();
    await claim.release();
    expect(await store.getThread('igsid-1', 'guide')).toBeNull();
  });

  it('returns the most recently messaged thread for a user', async () => {
    const store = new InMemoryThreadStore();
    await store.claimComment(base);
    await store.claimComment({ ...base, ruleId: 'reel', commentId: 'comment-2', now: new Date(NOW.getTime() + 1000) });
    expect((await store.getLatestThread('igsid-1'))?.ruleId).toBe('reel');
    expect(await store.getLatestThread('someone-else')).toBeNull();
  });

  it('claims each follow-up once and can release it', async () => {
    const store = new InMemoryThreadStore();
    await store.claimComment(base);
    const later = new Date(NOW.getTime() + 5000);
    const first = await store.claimFollowUp({ userId: 'igsid-1', ruleId: 'guide', index: 0, now: later });
    expect(first.status).toBe('claimed');
    expect((await store.claimFollowUp({ userId: 'igsid-1', ruleId: 'guide', index: 0, now: later })).status).toBe(
      'already_sent',
    );
    expect((await store.getThread('igsid-1', 'guide'))?.lastSentAt).toEqual(later);
    if (first.status !== 'claimed') throw new Error('expected claim');
    await first.release();
    const thread = await store.getThread('igsid-1', 'guide');
    expect(thread?.sentFollowUps).toEqual([]);
    expect(thread?.lastSentAt).toEqual(NOW);
  });

  it('returns copies, not live state', async () => {
    const store = new InMemoryThreadStore();
    await store.claimComment(base);
    const copy = await store.getThread('igsid-1', 'guide');
    copy?.sentFollowUps.push(9);
    expect((await store.getThread('igsid-1', 'guide'))?.sentFollowUps).toEqual([]);
  });
});
