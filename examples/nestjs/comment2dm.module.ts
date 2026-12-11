import { Module } from '@nestjs/common';
import { createComment2dm, type Comment2dm } from 'comment2dm';
import { COMMENT2DM } from './comment2dm.token.js';
import { MetaWebhookController } from './meta-webhook.controller.js';

@Module({
  controllers: [MetaWebhookController],
  providers: [
    {
      provide: COMMENT2DM,
      useFactory: (): Comment2dm =>
        createComment2dm({
          appSecret: process.env.META_APP_SECRET!,
          verifyToken: process.env.META_VERIFY_TOKEN!,
          pageId: process.env.META_PAGE_ID!,
          pageToken: process.env.META_PAGE_TOKEN!,
          rules: [{ triggers: ['guide'], match: 'contains', dm: { text: 'Here is the guide: https://example.com/guide' } }],
        }),
    },
  ],
  exports: [COMMENT2DM],
})
export class Comment2dmModule {}
