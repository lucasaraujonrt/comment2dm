import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Comment2dmModule } from '../examples/nestjs/comment2dm.module.js';
import { COMMENT2DM } from '../examples/nestjs/comment2dm.token.js';
import { createComment2dm } from '../src/comment2dm.js';
import { APP_SECRET, FakeClient, NOW, PAGE_ID, PAGE_TOKEN, VERIFY_TOKEN, commentPayload, sign } from './helpers.js';

describe('NestJS example', () => {
  let app: INestApplication;
  let baseUrl: string;
  const client = new FakeClient();

  beforeAll(async () => {
    vi.stubEnv('META_APP_SECRET', APP_SECRET);
    vi.stubEnv('META_VERIFY_TOKEN', VERIFY_TOKEN);
    vi.stubEnv('META_PAGE_ID', PAGE_ID);
    vi.stubEnv('META_PAGE_TOKEN', PAGE_TOKEN);
    app = await NestFactory.create(Comment2dmModule, { rawBody: true, logger: false, abortOnError: false });
    // Swap the provider's Graph client for a fake by replacing the bot.
    const bot = createComment2dm({
      appSecret: APP_SECRET,
      verifyToken: VERIFY_TOKEN,
      pageId: PAGE_ID,
      pageToken: PAGE_TOKEN,
      rules: [{ triggers: ['guide'], match: 'contains', dm: { text: 'Hi' } }],
      client,
      clock: () => NOW,
    });
    Object.assign(app.get(COMMENT2DM), bot);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('answers the verification GET', async () => {
    const ok = await fetch(
      `${baseUrl}/webhooks/meta?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=99`,
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('99');
    const bad = await fetch(`${baseUrl}/webhooks/meta?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=99`);
    expect(bad.status).toBe(403);
  });

  it('verifies the raw body and sends the DM', async () => {
    const body = JSON.stringify(commentPayload({ text: 'send the guide' }));
    const res = await fetch(`${baseUrl}/webhooks/meta`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body) },
      body,
    });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(client.sent).toHaveLength(1));
    expect(client.sent[0]).toMatchObject({ type: 'private_reply', commentId: 'comment-1' });
  });

  it('rejects a bad signature with 403', async () => {
    const body = JSON.stringify(commentPayload({ commentId: 'comment-2' }));
    const res = await fetch(`${baseUrl}/webhooks/meta`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body, 'wrong') },
      body,
    });
    expect(res.status).toBe(403);
  });
});
