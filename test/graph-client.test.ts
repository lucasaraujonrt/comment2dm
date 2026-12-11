import { describe, expect, it, vi } from 'vitest';
import { GraphClient, GraphError } from '../src/graph-client.js';

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function client(fetchMock: ReturnType<typeof vi.fn>, extra: Partial<ConstructorParameters<typeof GraphClient>[0]> = {}) {
  return new GraphClient({
    accessToken: 'page-token',
    accountId: 'page-id',
    fetch: fetchMock as unknown as typeof fetch,
    sleep: () => Promise.resolve(),
    ...extra,
  });
}

function bodyOf(fetchMock: ReturnType<typeof vi.fn>, call = 0): unknown {
  const init = fetchMock.mock.calls[call]?.[1] as RequestInit;
  return JSON.parse(String(init.body));
}

describe('GraphClient', () => {
  it('sends a private reply addressed by comment id, with quick replies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ message_id: 'out-1' }));
    await client(fetchMock).sendPrivateReply('comment-1', {
      text: 'Want it?',
      buttons: [{ title: 'Yes', payload: 'YES' }, { title: 'Not now' }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://graph.facebook.com/v27.0/page-id/messages');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer page-token', 'Content-Type': 'application/json' },
    });
    expect(bodyOf(fetchMock)).toEqual({
      recipient: { comment_id: 'comment-1' },
      message: {
        text: 'Want it?',
        quick_replies: [
          { content_type: 'text', title: 'Yes', payload: 'YES' },
          { content_type: 'text', title: 'Not now', payload: 'Not now' },
        ],
      },
    });
  });

  it('omits quick_replies when there are no buttons', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({}));
    await client(fetchMock).sendPrivateReply('comment-1', { text: 'Hi' });
    expect(bodyOf(fetchMock)).toEqual({ recipient: { comment_id: 'comment-1' }, message: { text: 'Hi' } });
  });

  it('sends a follow-up addressed by IGSID', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({}));
    await client(fetchMock).sendMessage('igsid-1', { text: 'Here it is' });
    expect(bodyOf(fetchMock)).toEqual({ recipient: { id: 'igsid-1' }, message: { text: 'Here it is' } });
  });

  it('posts a public comment reply with the message as a query parameter', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ id: 'reply-1' }));
    await client(fetchMock).replyToComment('comment-1', 'Check your DMs & enjoy');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://graph.facebook.com/v27.0/comment-1/replies?message=Check+your+DMs+%26+enjoy');
    expect((init as RequestInit).body).toBeUndefined();
  });

  it('uses the configured host and version', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({}));
    await client(fetchMock, { host: 'graph.instagram.com', apiVersion: 'v26.0' }).sendMessage('u', { text: 'x' });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://graph.instagram.com/v26.0/page-id/messages');
  });

  it.each([
    [429, {}],
    [400, { error: { code: 4 } }],
    [400, { error: { code: 17 } }],
    [400, { error: { code: '613' } }],
  ])('retries once on rate limit (HTTP %i, %j)', async (status, body) => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn().mockResolvedValueOnce(response(body, status)).mockResolvedValueOnce(response({}));
    await client(fetchMock, { sleep }).sendMessage('u', { text: 'x' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('gives up after the single retry', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ error: { code: 4 } }, 400));
    await expect(client(fetchMock).sendMessage('u', { text: 'x' })).rejects.toBeInstanceOf(GraphError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors and exposes code and subcode', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(response({ error: { code: 10, error_subcode: 2534022, message: 'outside window' } }, 400));
    const error = await client(fetchMock)
      .sendPrivateReply('comment-1', { text: 'x' })
      .catch((e: unknown) => e);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(GraphError);
    expect(error).toMatchObject({ status: 400, code: 10, subcode: 2534022 });
    expect((error as Error).message).toBe('Graph API request failed with HTTP 400 (code 10, subcode 2534022)');
  });

  it('handles non-JSON error bodies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('oops', { status: 500 }));
    await expect(client(fetchMock).sendMessage('u', { text: 'x' })).rejects.toThrow(
      'Graph API request failed with HTTP 500',
    );
  });

  it('propagates network failures', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(client(fetchMock).sendMessage('u', { text: 'x' })).rejects.toThrow('fetch failed');
  });
});
