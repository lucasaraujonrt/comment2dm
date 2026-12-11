import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Checks Meta's `X-Hub-Signature-256` header: `sha256=` + HMAC-SHA256 of the
 * raw request body with the app secret. Pass the body exactly as received;
 * a re-serialized JSON object will not match.
 */
export function verifySignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const expected = Buffer.from(
    'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex'),
  );
  const received = Buffer.from(signatureHeader.trim());
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}
