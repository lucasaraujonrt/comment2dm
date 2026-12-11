import type { IncomingMessage, ServerResponse } from 'node:http';
import { logFailures, type Comment2dm, type EventResult } from '../comment2dm.js';

/** The parts of an Express request this adapter reads. */
export type ExpressLikeRequest = IncomingMessage & {
  query?: Record<string, unknown>;
  /** A Buffer or string; mount the route with `express.raw({ type: 'application/json' })`. */
  body?: unknown;
};

export type ExpressLikeResponse = ServerResponse;

export type ExpressAdapterOptions = {
  /**
   * `background` (default) answers 200 right after the signature check and
   * processes afterwards, as Meta expects a fast ack. `await` answers after
   * processing; use it when the platform stops work once the response is sent.
   */
  mode?: 'background' | 'await';
  /** Receives every batch of results. Default: log failures with `console.error`. */
  onResults?: (results: EventResult[]) => void;
};

function send(res: ExpressLikeResponse, status: number, body: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(body);
}

function rawBodyOf(req: ExpressLikeRequest): string | Uint8Array | null {
  if (typeof req.body === 'string') return req.body;
  if (req.body instanceof Uint8Array) return req.body;
  return null;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Express handlers. `express.json()` must not run before `webhook`: the
 * signature is computed over the raw bytes.
 *
 * ```ts
 * app.get('/webhook', handlers.verify);
 * app.post('/webhook', express.raw({ type: 'application/json' }), handlers.webhook);
 * ```
 */
export function createExpressHandlers(
  bot: Comment2dm,
  options: ExpressAdapterOptions = {},
) {
  const onResults = options.onResults ?? logFailures;
  const mode = options.mode ?? 'background';

  return {
    verify(req: ExpressLikeRequest, res: ExpressLikeResponse): void {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const reply = bot.handleVerify(url.searchParams);
      send(res, reply.status, reply.body);
    },

    async webhook(req: ExpressLikeRequest, res: ExpressLikeResponse): Promise<void> {
      const rawBody = rawBodyOf(req);
      if (rawBody === null) {
        send(res, 400, 'Expected a raw body; use express.raw({ type: "application/json" })');
        return;
      }
      const accepted = bot.acceptWebhook(
        rawBody,
        headerValue(req.headers['x-hub-signature-256']),
      );
      if (accepted.status !== 200) {
        send(res, accepted.status, accepted.status === 403 ? 'Forbidden' : 'Bad Request');
        return;
      }

      const run = async () => {
        const results: EventResult[] = [];
        for (const event of accepted.events) {
          results.push(await bot.processEvent(event));
        }
        onResults(results);
      };

      if (mode === 'await') {
        await run();
        send(res, 200, 'EVENT_RECEIVED');
        return;
      }
      send(res, 200, 'EVENT_RECEIVED');
      void run().catch((error: unknown) => {
        console.error('[comment2dm] result handler failed', error);
      });
    },
  };
}
