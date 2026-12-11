import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Comment2dmModule } from './comment2dm.module.js';

async function bootstrap() {
  // rawBody: true keeps the exact bytes for the X-Hub-Signature-256 check.
  const app = await NestFactory.create(Comment2dmModule, { rawBody: true });
  await app.listen(3000);
}

void bootstrap();
