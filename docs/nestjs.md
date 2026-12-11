# NestJS

comment2dm has no framework dependency, so NestJS needs no adapter: a provider holds the bot, a controller calls it. Tested with NestJS 11 on the Express platform (`test/nestjs.test.ts` boots this exact example).

Two things matter:

1. **Raw body.** Create the app with `rawBody: true` and pass `req.rawBody` to `acceptWebhook`. Do not verify the signature against the parsed `@Body()`.
2. **Token in its own file.** If the module and the controller import each other, the token is `undefined` when the decorator runs and Nest fails with "can't resolve dependencies of the controller (?)".

## main.ts

```ts
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Comment2dmModule } from './comment2dm.module.js';

async function bootstrap() {
  // rawBody: true keeps the exact bytes for the X-Hub-Signature-256 check.
  const app = await NestFactory.create(Comment2dmModule, { rawBody: true });
  await app.listen(3000);
}

void bootstrap();
```

## comment2dm.token.ts

```ts
/** Injection token for the Comment2dm instance. Own file to avoid a module/controller import cycle. */
export const COMMENT2DM = Symbol('COMMENT2DM');
```

## comment2dm.module.ts

```ts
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
```

## meta-webhook.controller.ts

```ts
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Post,
  Query,
  Req,
  Res,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { type Comment2dm, type WebhookEvent } from 'comment2dm';
import { COMMENT2DM } from './comment2dm.token.js';

@Controller('webhooks/meta')
export class MetaWebhookController {
  private readonly logger = new Logger(MetaWebhookController.name);

  constructor(@Inject(COMMENT2DM) private readonly bot: Comment2dm) {}

  @Get()
  verify(@Query() query: Record<string, string>, @Res() res: Response): void {
    const reply = this.bot.handleVerify(query);
    res.status(reply.status).send(reply.body);
  }

  @Post()
  @HttpCode(200)
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
  ): string {
    // Needs NestFactory.create(AppModule, { rawBody: true }).
    const accepted = this.bot.acceptWebhook(req.rawBody ?? '', signature);
    if (accepted.status === 403) throw new ForbiddenException();
    if (accepted.status === 400) throw new BadRequestException();

    // Ack now, process after. In production, push to a queue (BullMQ) instead.
    void this.process(accepted.events);
    return 'EVENT_RECEIVED';
  }

  private async process(events: WebhookEvent[]): Promise<void> {
    for (const event of events) {
      const result = await this.bot.processEvent(event);
      const failures =
        result.outcome === 'error' ? [result.error] : result.outcome === 'sent' ? result.warnings : [];
      for (const failure of failures) {
        this.logger.error(`comment2dm ${failure.step} failed`, failure.error as Error);
      }
    }
  }
}
```

## Production notes

- **Queue.** Replace `void this.process(...)` with a BullMQ (`@nestjs/bullmq`) job per event. Events are plain JSON. In the processor, call `bot.processEvent(event)` and throw on `outcome: 'error'` so BullMQ retries; the claim was released.
- **Config.** Build the bot in `useFactory` with `ConfigService` injected (`inject: [ConfigService]`) instead of `process.env`.
- **Store.** Implement `ThreadStore` with your ORM and pass it as `store`; see [storage.md](storage.md). Make `claimComment` a transaction with a unique key on the comment id.
- **Guards.** The signature check happens inside `acceptWebhook`; a separate signature guard is not needed. Mark the route public if you have a global auth guard.
- **Fastify platform.** Also works with `rawBody: true`; `req.rawBody` is set the same way. Not covered by the test.
