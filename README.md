# comment2dm

Comment-to-DM automation for Instagram.

Someone comments a keyword on your post. Your account answers them in a private DM, optionally replies publicly under the comment, and can continue the conversation when they tap a button or reply. You describe this as plain JSON rules and run it on your own server, with your own Meta app.

- Rules as JSON: triggers, `exact` or `contains` matching, per-post filters, quick-reply buttons, follow-ups.
- Verifies Meta's `X-Hub-Signature-256` on every webhook.
- Dedupes redelivered comments and caps one DM per user and rule per 24 hours.
- Respects Meta's 7-day window for private replies.
- Never swallows errors: every event returns a result (`sent`, `ignored` with a reason, or `error` with the failed step).
- No framework required. Adapters for Express and Fetch-style handlers (Next.js, Hono, Bun, Deno, Workers).

This project is not affiliated with or endorsed by Meta. Instagram is a trademark of Meta Platforms, Inc.

## Install

```sh
npm install comment2dm
```

Node.js 18.17 or newer. ESM only.

## How it works

1. Meta sends a `comments` webhook when someone comments on your post.
2. comment2dm checks the signature, finds the first rule whose triggers match, and checks the per-user cap.
3. It sends a **private reply**: a DM addressed by `comment_id`. Meta allows one private reply per comment, within 7 days of the comment.
4. If the rule has `commentReply`, it posts that text publicly under the comment.
5. If the user answers the DM (types or taps a quick-reply button), Meta sends a `messages` webhook. When the answer matches a follow-up of the same rule, comment2dm sends it. Each follow-up goes out at most once per conversation. The user's answer opens Meta's 24-hour messaging window, so follow-ups are sent by user id (IGSID).

## Meta setup

You need your own Meta app. Nothing here goes through a third-party service.

1. **Account.** An Instagram professional account (Business or Creator). With Facebook Login, it must be linked to a Facebook Page.
2. **App.** Create an app in the [Meta App Dashboard](https://developers.facebook.com/apps) and add the Instagram product. Pick one login flow:
   - **Instagram API with Facebook Login**: tokens and ids come from the linked Page. Graph host `graph.facebook.com` (the default).
   - **Instagram API with Instagram Login**: tokens come from the Instagram account. Set `graph.host` to `graph.instagram.com` and use the Instagram account id as `pageId`.
3. **Permissions.** Meta's pages list slightly different sets per flow, so confirm the final list in your App Dashboard:
   - Facebook Login: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, `pages_manage_metadata`, `pages_read_engagement`, `pages_show_list`. Meta's private-reply page also mentions `pages_messaging`, and `ads_management` or `ads_read` when the user has a Business Manager role on the Page.
   - Instagram Login: `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages`.
4. **Access level.** In development (Standard Access) the app only receives events from people with a role on the app. To answer the public, you need Advanced Access for these permissions, which requires App Review.
5. **Webhook.** Subscribe your callback URL with your verify token, then subscribe these fields:
   - `comments` (new comments)
   - `messages` (DM replies and quick-reply taps)
   - `messaging_postbacks` (optional, if you send buttons that produce postbacks)
6. **Token.** Generate a long-lived Page access token (Facebook Login) or Instagram user token (Instagram Login) and pass it as `pageToken`.

The default Graph API version is `v27.0`. Override it with `graph.apiVersion`.

## Quick start

### Express

```ts
import express from 'express';
import { createComment2dm, type Rule } from 'comment2dm';
import { createExpressHandlers } from 'comment2dm/express';
import rules from './rules.json' with { type: 'json' };

const bot = createComment2dm({
  appSecret: process.env.META_APP_SECRET!,
  verifyToken: process.env.META_VERIFY_TOKEN!,
  pageId: process.env.META_PAGE_ID!,
  pageToken: process.env.META_PAGE_TOKEN!,
  rules: rules as Rule[],
});

const handlers = createExpressHandlers(bot, {
  onResults: (results) => {
    for (const result of results) {
      if (result.outcome === 'error') console.error(result.error.step, result.error.error);
    }
  },
});

const app = express();
app.get('/webhooks/meta', handlers.verify);
// Raw body: the signature is computed over the exact bytes Meta sent.
app.post('/webhooks/meta', express.raw({ type: 'application/json' }), handlers.webhook);
app.listen(3000);
```

The webhook route must receive the raw body. Do not run `express.json()` on it before `handlers.webhook`.

### Fetch-style handler

```ts
// Next.js App Router: app/webhooks/meta/route.ts
import { createComment2dm } from 'comment2dm';
import { createFetchHandler } from 'comment2dm/fetch';

const bot = createComment2dm({
  appSecret: process.env.META_APP_SECRET!,
  verifyToken: process.env.META_VERIFY_TOKEN!,
  pageId: process.env.META_PAGE_ID!,
  pageToken: process.env.META_PAGE_TOKEN!,
  rules: [
    {
      triggers: ['guide'],
      match: 'contains',
      dm: { text: 'Here is the guide: https://example.com/guide' },
    },
  ],
});

const handler = createFetchHandler(bot);
export const GET = handler;
export const POST = handler;
```

On platforms that stop work after the response, pass `waitUntil` (for example `ctx.waitUntil` on Workers) so the handler answers immediately and keeps processing.

## Rules

Rules are plain JSON, so you can keep them in a file, a database or an admin UI.

```json
[
  {
    "id": "free-guide",
    "triggers": ["guide", "free guide"],
    "match": "contains",
    "commentReply": "Sent it to your DMs!",
    "dm": {
      "text": "Hi! Want the free guide?",
      "buttons": [
        { "title": "Yes, send it", "payload": "GUIDE_YES" },
        { "title": "Not now", "payload": "GUIDE_NO" }
      ]
    },
    "followUps": [
      {
        "triggers": ["GUIDE_YES", "yes"],
        "dm": { "text": "Here it is: https://example.com/guide" }
      },
      {
        "triggers": ["GUIDE_NO"],
        "dm": { "text": "No problem. Comment GUIDE again any time." }
      }
    ]
  },
  {
    "triggers": ["LINK"],
    "mediaIds": ["18000000000000001"],
    "dm": { "text": "Here is the link from the video: https://example.com/video" }
  }
]
```

| Field | Required | Meaning |
|---|---|---|
| `id` | no | Stable id for the 24h cap and follow-ups. Defaults to the first trigger, normalized. Set it if you might edit the triggers. |
| `triggers` | yes | Keywords. Matching ignores case, surrounding spaces and accents (`Café` matches `cafe`). |
| `match` | no | `exact` (default): the whole comment is the trigger. `contains`: the trigger appears as a whole word or phrase (`pro` matches "is it pro?" but not "problem"). |
| `mediaIds` | no | Only react on these posts. Omit to react on all posts. |
| `commentReply` | no | Public reply posted under the comment after the DM is sent. |
| `dm.text` | yes | The private reply. |
| `dm.buttons` | no | Quick replies: `{ "title", "payload"? }`. The payload defaults to the title and is what the user's tap sends back. |
| `followUps` | no | `{ "triggers", "match"?, "dm" }`. Sent when the user's reply or tapped payload matches. |

The first matching rule wins. `compileRules(rules)` validates rules and throws a `RuleValidationError` listing every problem; `createComment2dm` calls it for you.

## Results and errors

`handleWebhook` and `processEvent` never throw. Each event returns one result:

- `{ outcome: 'sent', actions, warnings }`: `actions` lists what went out. `warnings` holds non-fatal failures, such as a failed public comment reply after the DM was sent.
- `{ outcome: 'ignored', reason }`: for example `no_matching_rule`, `duplicate_comment`, `within_cap`, `own_account`, `private_reply_window_expired`, `no_matching_follow_up`.
- `{ outcome: 'error', error: { step, error } }`: the Graph API or your store failed. If a DM failed, the claim is released so a retry can send it.

Pass `onResult` to `createComment2dm` to receive every result. The HTTP adapters log failures with `console.error` unless you pass `onResults`.

## Answer fast, process in a queue

Meta expects a fast `200` and retries deliveries that time out. For production, check the signature, enqueue, answer, and process in a worker. Events are plain JSON.

```ts
import { createComment2dm, type WebhookEvent } from 'comment2dm';

declare const queue: {
  push(job: WebhookEvent): Promise<void>;
  process(worker: (job: WebhookEvent) => Promise<void>): void;
};

const bot = createComment2dm({
  appSecret: process.env.META_APP_SECRET!,
  verifyToken: process.env.META_VERIFY_TOKEN!,
  pageId: process.env.META_PAGE_ID!,
  pageToken: process.env.META_PAGE_TOKEN!,
  rules: [{ triggers: ['guide'], dm: { text: 'Here is the guide: https://example.com/guide' } }],
});

// In your POST route: check the signature, enqueue, answer 200 right away.
export async function onWebhook(rawBody: Buffer, signature: string | undefined) {
  const accepted = bot.acceptWebhook(rawBody, signature);
  for (const event of accepted.events) await queue.push(event);
  return accepted.status;
}

// In a worker: events are plain JSON, so they survive the queue.
queue.process(async (event) => {
  const result = await bot.processEvent(event);
  if (result.outcome === 'error') {
    throw result.error.error; // let the queue retry; the claim was released
  }
});
```

## Storage

State (seen comment ids, the 24h cap, sent follow-ups) lives in a `ThreadStore`. The default `InMemoryThreadStore` is for development and single-instance deployments: it is lost on restart and is not shared between instances.

For production, implement `ThreadStore` on your database. `claimComment` and `claimFollowUp` must be atomic, so two deliveries of the same comment produce one `claimed`. In SQL that means a unique key on the comment id and a row lock on `(userId, ruleId)`. See `src/store.ts` for the contract and the in-memory reference.

## Options

| Option | Default | |
|---|---|---|
| `appSecret`, `verifyToken`, `pageId`, `pageToken` | required | Your Meta app credentials. Empty values throw `Comment2dmConfigError`. |
| `rules` | required | Array of rules. |
| `store` | `InMemoryThreadStore` | Your `ThreadStore`. |
| `graph.apiVersion` | `v27.0` | Graph API version. |
| `graph.host` | `graph.facebook.com` | `graph.instagram.com` for Instagram Login. |
| `windows.capWindowMs` | 24h | One DM per user and rule inside this window. |
| `windows.followUpWindowMs` | 24h | Follow-ups only answer replies this soon after the last DM. |
| `windows.privateReplyWindowMs` | 7 days | Comments older than this are skipped. |
| `ownAccountIds` | `[pageId]` | Ids whose comments are ignored. The webhook's `entry.id` is also ignored as a sender. |
| `onResult`, `clock`, `client` | | Hooks for logging and tests. |

## Limits

- **One private reply per comment, within 7 days.** Meta's rule. A second DM to the same person needs them to answer first.
- **The 7-day check uses the webhook time.** The payload carries `entry.time` (when Meta sent the notification), not the comment's creation time. Meta rejects late private replies anyway; that rejection comes back as an `error` result.
- **24-hour messaging window.** Follow-ups only work after the user answers, and only within 24 hours of that answer.
- **Quick replies on private replies.** This library sends `quick_replies` with the private reply. Meta's private-reply pages do not document them explicitly; test them on your account before relying on them.
- **Public replies** work on top-level comments only, not hidden or live comments.
- **Rate limits.** Graph errors 4, 17, 613 and HTTP 429 are retried once. After that the event returns an `error`.
- **No scheduling, no broadcasts.** Every message answers something the user did, which is what Meta's policies allow.

## Development

```sh
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

## License

MIT
