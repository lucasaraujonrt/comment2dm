import { describe, expect, it, vi } from 'vitest';
import { createExpressHandlers, type ExpressLikeRequest, type ExpressLikeResponse } from '../src/adapters/express.js';
import { createFetchHandler } from '../src/adapters/fetch.js';
import { createComment2dm, type EventResult } from '../src/comment2dm.js';
import { APP_SECRET, FakeClient, NOW, PAGE_ID, PAGE_TOKEN, VERIFY_TOKEN, commentPayload, sign } from './helpers.js';

function makeBot(client = new FakeClient()) {
  return createComment2dm({
    appSecret: APP_SECRET,
    verifyToken: VERIFY_TOKEN,
    pageId: PAGE_ID,
    pageToken: PAGE_TOKEN,
    rules: [{ triggers: ['guide'], dm: { text: 'Hi' } }],
    client,
    clock: () => NOW,
  });
}

const URL_BASE = 'https://hooks.example.test/webhook';

describe('createFetchHandler', () => {
  it('answers the verification GET', async () => {
    const handler = createFetchHandler(makeBot());
    const ok = await handler(
      new Request(`${URL_BASE}?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=42`),
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('42');
    const bad = await handler(new Request(`${URL_BASE}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=42`));
    expect(bad.status).toBe(403);
  });

  it('processes a signed POST before answering when there is no waitUntil', async () => {
    const client = new FakeClient();
    const onResults = vi.fn();
    const handler = createFetchHandler(makeBot(client), { onResults });
    const body = JSON.stringify(commentPayload());
    const res = await handler(
      new Request(URL_BASE, { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }),
    );
    expect(res.status).toBe(200);
    expect(client.sent).toHaveLength(1);
    expect(onResults).toHaveBeenCalledWith([expect.objectContaining({ outcome: 'sent' })]);
  });

  it('answers first and hands processing to waitUntil', async () => {
    const client = new FakeClient();
    const pending: Promise<unknown>[] = [];
    const handler = createFetchHandler(makeBot(client), { waitUntil: (p) => pending.push(p), onResults: () => {} });
    const body = JSON.stringify(commentPayload());
    const res = await handler(
      new Request(URL_BASE, { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }),
    );
    expect(res.status).toBe(200);
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(client.sent).toHaveLength(1);
  });

  it('rejects bad signatures and other methods', async () => {
    const handler = createFetchHandler(makeBot());
    const body = JSON.stringify(commentPayload());
    const forbidden = await handler(
      new Request(URL_BASE, { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body, 'nope') } }),
    );
    expect(forbidden.status).toBe(403);
    expect((await handler(new Request(URL_BASE, { method: 'PUT', body }))).status).toBe(405);
  });

  it('logs failures by default', async () => {
    const client = new FakeClient();
    client.failPrivateReply = new Error('graph down');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = createFetchHandler(makeBot(client));
    const body = JSON.stringify(commentPayload());
    await handler(new Request(URL_BASE, { method: 'POST', body, headers: { 'x-hub-signature-256': sign(body) } }));
    expect(spy).toHaveBeenCalledWith('[comment2dm] private_reply failed', new Error('graph down'));
    spy.mockRestore();
  });
});

function fakeRes() {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: '',
    setHeader(name: string, value: string) {
      res.headers[name] = value;
    },
    end(body: string) {
      res.body = body;
    },
  };
  return res;
}

function fakeReq(input: { url?: string; body?: unknown; signature?: string }): ExpressLikeRequest {
  return {
    url: input.url ?? '/webhook',
    body: input.body,
    headers: input.signature ? { 'x-hub-signature-256': input.signature } : {},
  } as unknown as ExpressLikeRequest;
}

describe('createExpressHandlers', () => {
  it('answers the verification GET', () => {
    const handlers = createExpressHandlers(makeBot());
    const res = fakeRes();
    handlers.verify(
      fakeReq({ url: `/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=7` }),
      res as unknown as ExpressLikeResponse,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('7');
  });

  it('acks 200 then processes in the background', async () => {
    const client = new FakeClient();
    let resolveResults!: (results: EventResult[]) => void;
    const done = new Promise<EventResult[]>((resolve) => (resolveResults = resolve));
    const handlers = createExpressHandlers(makeBot(client), { onResults: resolveResults });
    const body = JSON.stringify(commentPayload());
    const res = fakeRes();
    await handlers.webhook(fakeReq({ body: Buffer.from(body), signature: sign(body) }), res as unknown as ExpressLikeResponse);
    expect(res.statusCode).toBe(200);
    const results = await done;
    expect(results[0]).toMatchObject({ outcome: 'sent' });
    expect(client.sent).toHaveLength(1);
  });

  it('in await mode, answers after processing', async () => {
    const client = new FakeClient();
    const handlers = createExpressHandlers(makeBot(client), { mode: 'await', onResults: () => {} });
    const body = JSON.stringify(commentPayload());
    const res = fakeRes();
    await handlers.webhook(fakeReq({ body, signature: sign(body) }), res as unknown as ExpressLikeResponse);
    expect(client.sent).toHaveLength(1);
    expect(res.statusCode).toBe(200);
  });

  it('rejects a parsed (non-raw) body with 400 and a bad signature with 403', async () => {
    const handlers = createExpressHandlers(makeBot());
    const parsed = fakeRes();
    await handlers.webhook(fakeReq({ body: commentPayload(), signature: 'x' }), parsed as unknown as ExpressLikeResponse);
    expect(parsed.statusCode).toBe(400);

    const body = JSON.stringify(commentPayload());
    const forbidden = fakeRes();
    await handlers.webhook(
      fakeReq({ body: Buffer.from(body), signature: sign(body, 'nope') }),
      forbidden as unknown as ExpressLikeResponse,
    );
    expect(forbidden.statusCode).toBe(403);
  });
});
