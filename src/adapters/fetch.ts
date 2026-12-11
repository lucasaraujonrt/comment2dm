import { logFailures, type Comment2dm, type EventResult } from '../comment2dm.js';

export type FetchAdapterOptions = {
  /**
   * Keeps processing alive after the response, for example
   * `ctx.waitUntil` on Cloudflare Workers or `waitUntil` from `@vercel/functions`.
   * When set, the handler answers 200 right away. Without it, the handler
   * processes first and answers after.
   */
  waitUntil?: (promise: Promise<unknown>) => void;
  /** Receives every batch of results. Default: log failures with `console.error`. */
  onResults?: (results: EventResult[]) => void;
};

/**
 * A `(Request) => Promise<Response>` handler for runtimes with the Fetch API
 * (Next.js route handlers, Hono, Bun, Deno, Workers). GET verifies, POST
 * handles events; other methods get 405.
 */
export function createFetchHandler(
  bot: Comment2dm,
  options: FetchAdapterOptions = {},
): (request: Request) => Promise<Response> {
  const onResults = options.onResults ?? logFailures;

  return async (request) => {
    if (request.method === 'GET') {
      const reply = bot.handleVerify(new URL(request.url).searchParams);
      return new Response(reply.body, { status: reply.status });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, POST' } });
    }

    const rawBody = new Uint8Array(await request.arrayBuffer());
    const accepted = bot.acceptWebhook(rawBody, request.headers.get('x-hub-signature-256'));
    if (accepted.status !== 200) {
      return new Response(accepted.status === 403 ? 'Forbidden' : 'Bad Request', {
        status: accepted.status,
      });
    }

    const run = (async () => {
      const results: EventResult[] = [];
      for (const event of accepted.events) {
        results.push(await bot.processEvent(event));
      }
      onResults(results);
    })();

    if (options.waitUntil) {
      options.waitUntil(run);
    } else {
      await run;
    }
    return new Response('EVENT_RECEIVED', { status: 200 });
  };
}
