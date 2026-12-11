# Storage

All state lives behind `ThreadStore`:

```ts
interface ThreadStore {
  getThread(userId: string, ruleId: string): Promise<Thread | null>;
  getLatestThread(userId: string): Promise<Thread | null>; // highest lastSentAt
  claimComment(input: {
    userId: string; ruleId: string; mediaId: string; commentId: string;
    now: Date; capWindowMs: number;
  }): Promise<
    | { status: 'claimed'; release(): Promise<void> }
    | { status: 'duplicate_comment' }
    | { status: 'within_cap' }
  >;
  claimFollowUp(input: { userId: string; ruleId: string; index: number; now: Date }): Promise<
    | { status: 'claimed'; release(): Promise<void> }
    | { status: 'already_sent' }
  >;
}

type Thread = {
  userId: string; ruleId: string; mediaId: string; commentId: string;
  initialDmAt: Date; lastSentAt: Date; sentFollowUps: number[];
};
```

## Contract

- **Claim before send.** The bot claims, then calls the Graph API, then calls `release()` if the call failed.
- **`claimComment` is atomic.** Two concurrent calls with the same `commentId` yield one `claimed`, and two concurrent calls for the same `(userId, ruleId)` with different comments yield one `claimed` and one `within_cap`. The comment id is remembered across rules (a comment only ever gets one private reply).
- **The cap.** If a thread for `(userId, ruleId)` exists and `now - initialDmAt < capWindowMs`, return `within_cap` and do not mark the comment as seen. Otherwise create or replace the thread with `initialDmAt = lastSentAt = now`, `sentFollowUps = []`.
- **`claimFollowUp` is atomic.** If `index` is already in `sentFollowUps`, return `already_sent`. Otherwise add it and set `lastSentAt = now`.
- **`release()`** undoes exactly that claim and nothing newer: forget the comment id and restore the previous thread (or delete it) only if the thread still belongs to this claim's comment; or remove the follow-up index and restore `lastSentAt`. It must be safe to call twice.
- Return copies; the bot never mutates what you return.

`InMemoryThreadStore` (`src/store.ts`) is the reference implementation and its tests (`test/store.test.ts`) describe the expected behavior. Reuse those tests against your store.

## SQL sketch

```sql
create table comment2dm_seen_comments (
  comment_id text primary key,
  seen_at timestamptz not null default now()
);

create table comment2dm_threads (
  user_id text not null,
  rule_id text not null,
  media_id text not null,
  comment_id text not null,
  initial_dm_at timestamptz not null,
  last_sent_at timestamptz not null,
  sent_follow_ups int[] not null default '{}',
  primary key (user_id, rule_id)
);
create index on comment2dm_threads (user_id, last_sent_at desc);
```

`claimComment` in one transaction:

1. `select pg_advisory_xact_lock(hashtextextended($1 || chr(0) || $2, 0))`, where `$1` is the user id and `$2` the rule id. This serializes claims for the pair even when no thread row exists yet. A `select ... for update` alone is not enough: it locks nothing for a new user, so two concurrent comments would both pass the cap.
2. `select 1 from comment2dm_seen_comments where comment_id = $3`; found → `duplicate_comment`.
3. `select * from comment2dm_threads where user_id = $1 and rule_id = $2`. If found and `now - initial_dm_at < cap`, return `within_cap`.
4. `insert into comment2dm_seen_comments (comment_id) values ($3) on conflict do nothing`; zero rows → `duplicate_comment` (the same comment raced in under another rule).
5. Upsert the thread with `comment_id = $3`. Keep the previous row (or `null`) in memory for `release()`.

`release()` undoes only its own claim, in a transaction that takes the same advisory lock:

1. `delete from comment2dm_seen_comments where comment_id = $3`.
2. With a previous row: `update comment2dm_threads set <previous values> where user_id = $1 and rule_id = $2 and comment_id = $3`. Without: `delete from comment2dm_threads where user_id = $1 and rule_id = $2 and comment_id = $3`.
3. Zero rows in step 2 means a newer claim replaced the thread; leave it alone.

`claimFollowUp`: `update comment2dm_threads set sent_follow_ups = array_append(sent_follow_ups, $3), last_sent_at = $4 where user_id = $1 and rule_id = $2 and not ($3 = any(sent_follow_ups)) returning *`; zero rows → `already_sent`. Its `release()`: `update ... set sent_follow_ups = array_remove(sent_follow_ups, $3), last_sent_at = case when last_sent_at = $4 then <previous last_sent_at> else last_sent_at end where user_id = $1 and rule_id = $2 and comment_id = <thread comment id>`.

Prune `comment2dm_seen_comments` older than 8 days and threads older than your cap plus follow-up windows with a periodic job.
