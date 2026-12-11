# API reference

Everything below is exported from `comment2dm` unless noted. Adapters live in `comment2dm/express` and `comment2dm/fetch`.

## createComment2dm(options)

Validates credentials and rules, then returns a `Comment2dm` object. Throws `Comment2dmConfigError` (bad credentials) or `RuleValidationError` (bad rules) synchronously, listing every problem at once.

```ts
import { createComment2dm } from 'comment2dm';

const bot = createComment2dm({
  appSecret: process.env.META_APP_SECRET!,
  verifyToken: process.env.META_VERIFY_TOKEN!,
  pageId: process.env.META_PAGE_ID!,
  pageToken: process.env.META_PAGE_TOKEN!,
  rules: [{ triggers: ['guide'], dm: { text: 'Here is the guide: https://example.com/guide' } }],
});
```

| Option | Type | Default | Meaning |
|---|---|---|---|
| `appSecret` | `string` | required | Meta app secret. Signs every webhook POST. |
| `verifyToken` | `string` | required | Any string you choose; Meta echoes it when you subscribe the webhook. |
| `pageId` | `string` | required | Page id (Facebook Login) or Instagram professional account id (Instagram Login). Used in `/{pageId}/messages` and ignored as a sender. |
| `pageToken` | `string` | required | Page access token, or Instagram user token with Instagram Login. |
| `rules` | `Rule[]` | required | See [rules.md](rules.md). |
| `store` | `ThreadStore` | `new InMemoryThreadStore()` | See [storage.md](storage.md). |
| `graph.apiVersion` | `string` | `'v27.0'` | Graph API version. |
| `graph.host` | `string` | `'graph.facebook.com'` | `'graph.instagram.com'` for Instagram Login. A bare host, no scheme or path. |
| `graph.timeoutMs` | `number` | `15000` | Per-request timeout. |
| `client` | `MessagingClient` | `GraphClient` | Replace the Graph transport (tests, logging, proxies). |
| `ownAccountIds` | `string[]` | `[pageId]` | Senders to ignore. The webhook's `entry.id` is always ignored as a sender too. |
| `windows.capWindowMs` | `number` | 24h | One private reply per user and rule inside this window. |
| `windows.followUpWindowMs` | `number` | 24h | Follow-ups only answer replies this soon after the last message we sent. |
| `windows.privateReplyWindowMs` | `number` | 7 days | Comment notifications older than this are skipped. |
| `clock` | `() => Date` | `() => new Date()` | Inject time in tests. |
| `onResult` | `(result: EventResult) => void` | none | Called once per processed event, errors included. |

## Comment2dm methods

### handleVerify(query) → `{ status, body }`

For Meta's subscription GET. `query` is a `URLSearchParams` or a plain object (`req.query`). Returns `{ status: 200, body: challenge }` when `hub.mode` is `subscribe`, `hub.verify_token` equals `verifyToken` and `hub.challenge` is present. Otherwise `{ status: 403, body: 'Forbidden' }`.

### acceptWebhook(rawBody, signatureHeader) → `{ status, events }`

Checks `X-Hub-Signature-256` against the raw bytes and parses the JSON. Sends nothing.

- `status: 403`, `events: []`: missing or wrong signature.
- `status: 400`, `events: []`: body is not JSON.
- `status: 200`, `events`: zero or more `WebhookEvent`s. Unknown objects and fields are skipped, never thrown on.

`rawBody` is a `string` or `Uint8Array` (a Node `Buffer` works). It must be the exact bytes Meta sent; a re-serialized object will not verify. Events are plain JSON and safe to put on a queue.

### processEvent(event) → `Promise<EventResult>`

Decides, claims in the store, then calls the Graph API. Never throws. Also calls `onResult`.

### handleWebhook(rawBody, signatureHeader) → `Promise<{ status, results }>`

`acceptWebhook`, then `processEvent` for each event in order. Answer Meta with `status`.

### rules

The compiled rules (`CompiledRule[]`): defaults filled, triggers normalized.

## EventResult

```ts
type EventResult =
  | { outcome: 'sent'; event: WebhookEvent; actions: SentAction[]; warnings: StepError[] }
  | { outcome: 'ignored'; event: WebhookEvent; reason: IgnoreReason }
  | { outcome: 'error'; event: WebhookEvent; error: StepError };

type SentAction =
  | { type: 'private_reply'; ruleId: string; commentId: string }
  | { type: 'comment_reply'; ruleId: string; commentId: string }
  | { type: 'follow_up'; ruleId: string; userId: string; index: number };

type StepError = { step: ErrorStep; error: unknown; releaseError?: unknown };
```

### Ignore reasons (`IGNORE_REASONS`)

| Reason | Event | Meaning |
|---|---|---|
| `own_account` | both | The sender is `pageId`, one of `ownAccountIds`, or the webhook's `entry.id`. |
| `no_matching_rule` | comment | No rule's triggers match, or the matching rules' `mediaIds` exclude this post. |
| `private_reply_window_expired` | comment | The notification is older than `windows.privateReplyWindowMs` (7 days). |
| `duplicate_comment` | comment | This comment id was already handled (Meta redelivery). |
| `within_cap` | comment | This user already got this rule's DM inside `windows.capWindowMs`. |
| `no_thread` | message | The user never got a DM from any rule. |
| `follow_up_window_expired` | message | The reply came later than `windows.followUpWindowMs` after our last message. |
| `rule_removed` | message | The user's conversation belongs to a rule id that no longer exists. |
| `no_matching_follow_up` | message | The reply matches none of the rule's follow-ups. |
| `follow_up_already_sent` | message | The matching follow-up already went out in this conversation. |

### Error steps (`ERROR_STEPS`)

| Step | Meaning | Claim |
|---|---|---|
| `lookup` | The store failed while reading the thread. | none taken |
| `claim` | The store failed while claiming. | none taken |
| `private_reply` | The Graph API rejected the private reply. | released; a retry can send |
| `comment_reply` | The public reply failed. Appears in `warnings` of a `sent` result. | kept, so no second DM |
| `follow_up` | The Graph API rejected the follow-up. | released; a retry can send |
| `unexpected` | A bug or an unexpected throw. Please report it. | unknown |

`releaseError` is set when releasing the claim also failed; that user may then be skipped on retry.

Graph failures are `GraphError` instances with `status`, `code`, `subcode` and `graphBody`. See Meta's [Graph API error reference](https://developers.facebook.com/docs/graph-api/guides/error-handling).

## Events

```ts
type CommentEvent = {
  kind: 'comment';
  accountId: string | null;   // entry.id
  userId: string;             // commenter's IGSID
  username?: string;
  mediaId: string;
  commentId: string;
  text: string;
  receivedAtMs: number | null; // entry.time in ms (notification time)
};

type MessageEvent = {
  kind: 'message';
  accountId: string | null;
  userId: string;
  text: string;               // quick-reply or postback payload when present, else the text
};
```

## Adapters

### createFetchHandler(bot, options?) — `comment2dm/fetch`

Returns `(request: Request) => Promise<Response>`. `GET` verifies, `POST` handles events, other methods get `405`.

| Option | Default | Meaning |
|---|---|---|
| `waitUntil` | none | When set, answers `200` right away and passes processing to it. Without it, processes first, then answers. |
| `onResults` | `logFailures` | Receives every batch of results. |

Answers `200` to a correctly signed JSON POST, even if processing failed; failures go to `onResults`. A signed body that is not JSON gets `400`, a bad signature `403`.

### createExpressHandlers(bot, options?) — `comment2dm/express`

Returns `{ verify, webhook }`. Mount `webhook` behind `express.raw({ type: 'application/json' })`; a parsed body gets `400`.

| Option | Default | Meaning |
|---|---|---|
| `mode` | `'background'` | `background`: answer `200` after the signature check, then process. `await`: process, then answer. |
| `onResults` | `logFailures` | Receives every batch of results. |

### logFailures(results)

Logs `error` results and warnings with `console.error`.

## Lower-level exports

| Export | Use |
|---|---|
| `compileRules(rules)` | Validate and normalize rules without creating a bot. |
| `verifySignature(rawBody, header, appSecret)` | The signature check alone. Constant-time comparison. |
| `parseWebhookBody(body)` | Parsed JSON body → `WebhookEvent[]`. |
| `findRule`, `decideComment`, `decideMessage` | The pure decision functions. No I/O; pass `now`. |
| `matchesTrigger(text, trigger, mode)`, `normalizeKeyword(text)` | The matching used by rules. |
| `GraphClient`, `GraphError` | The Graph transport. |
| `InMemoryThreadStore` | Reference `ThreadStore`. |
| `checkCredentials`, `parseCredentials` | Credential validation. |
| `IGNORE_REASONS`, `ERROR_STEPS`, `CONFIG_PROBLEMS` | The value lists above, for exhaustive handling. |

### Config problems (`CONFIG_PROBLEMS`)

`app_secret_empty`, `verify_token_empty`, `page_id_empty`, `page_token_empty`, `graph_host_invalid`. Whitespace-only values count as empty.
