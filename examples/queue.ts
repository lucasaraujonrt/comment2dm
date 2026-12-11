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
