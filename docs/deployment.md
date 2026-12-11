# Deployment

## Answer Meta fast

Meta expects a quick `200` and redelivers webhooks that time out or fail. Redeliveries are safe (comments are deduped), but slow handlers waste them. Pick one:

| Setup | Use |
|---|---|
| Long-running server (Express, Fastify, Node http) | `createExpressHandlers(bot)`: answers `200` after the signature check, processes in the background. |
| Serverless with `waitUntil` (Workers, Vercel) | `createFetchHandler(bot, { waitUntil })`. |
| Serverless without `waitUntil` | `createFetchHandler(bot)`: processes, then answers. Fine for low volume. |
| Production at scale | `acceptWebhook` → queue → `processEvent` in a worker (below). |

## Queue pattern

`acceptWebhook` verifies and parses without side effects. Events are plain JSON. A worker calls `processEvent`; on `outcome: 'error'` the claim was released, so let the queue retry.

```ts
// Express: express.raw() gives req.body as a Buffer; req.get() returns a single string.
const accepted = bot.acceptWebhook(req.body, req.get('x-hub-signature-256'));
for (const event of accepted.events) await queue.push(event);
res.status(accepted.status).end();

// worker
const result = await bot.processEvent(event);
if (result.outcome === 'error') throw result.error.error;
```

Do not retry `ignored` results; they are final decisions.

## Raw body

The signature is HMAC-SHA256 over the exact bytes. Frameworks that parse JSON first break it:

- Express: `express.raw({ type: 'application/json' })` on the webhook route only.
- Next.js App Router: `await request.arrayBuffer()` (the fetch adapter does this).
- Fastify: register a raw-body content type parser for the route.

## Multiple instances

`InMemoryThreadStore` is per process. With more than one instance (or serverless), two instances can each DM the same person. Use a shared `ThreadStore`; see [storage.md](storage.md).

## Observability

Pass `onResult` (per event) or `onResults` (per batch, adapters). Log `outcome`, `reason`, `error.step`, `error.error.code`. A rise in `error` at `private_reply` usually means an expired token or a lost permission.
