import { describe, expect, it } from 'vitest';
import { verifySignature } from '../src/signature.js';
import { APP_SECRET, sign } from './helpers.js';

const body = '{"object":"instagram","entry":[]}';

describe('verifySignature', () => {
  it('accepts a valid signature for string and byte bodies', () => {
    expect(verifySignature(body, sign(body), APP_SECRET)).toBe(true);
    expect(verifySignature(new TextEncoder().encode(body), sign(body), APP_SECRET)).toBe(true);
  });

  it('rejects a missing header', () => {
    expect(verifySignature(body, undefined, APP_SECRET)).toBe(false);
    expect(verifySignature(body, '', APP_SECRET)).toBe(false);
  });

  it('rejects a signature made with another secret', () => {
    expect(verifySignature(body, sign(body, 'other-secret'), APP_SECRET)).toBe(false);
  });

  it('rejects a body changed after signing', () => {
    expect(verifySignature(body + ' ', sign(body), APP_SECRET)).toBe(false);
  });

  it('rejects malformed or wrong-length signatures without throwing', () => {
    expect(verifySignature(body, 'sha256=abc', APP_SECRET)).toBe(false);
    expect(verifySignature(body, sign(body).replace('sha256=', 'sha1=xx'), APP_SECRET)).toBe(false);
  });

  it('rejects everything when the secret is empty', () => {
    expect(verifySignature(body, sign(body, ''), '')).toBe(false);
  });
});
