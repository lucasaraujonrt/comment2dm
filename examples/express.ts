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
