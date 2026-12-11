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
