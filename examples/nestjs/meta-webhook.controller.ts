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
