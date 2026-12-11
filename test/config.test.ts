import { describe, expect, it } from 'vitest';
import { Comment2dmConfigError, checkCredentials, parseCredentials } from '../src/config.js';

const valid = {
  appSecret: 'secret',
  verifyToken: 'verify',
  pageId: '100000000000001',
  pageToken: 'token',
};

describe('credentials', () => {
  it('trims and returns valid credentials', () => {
    expect(parseCredentials({ ...valid, pageToken: ' token ' })).toEqual(valid);
  });

  it.each([
    ['appSecret', 'app_secret_empty'],
    ['verifyToken', 'verify_token_empty'],
    ['pageId', 'page_id_empty'],
    ['pageToken', 'page_token_empty'],
  ] as const)('reports %s when empty or whitespace', (key, problem) => {
    expect(checkCredentials({ ...valid, [key]: undefined })).toEqual([problem]);
    expect(checkCredentials({ ...valid, [key]: '   ' })).toEqual([problem]);
  });

  it('lists every problem at once', () => {
    expect(() =>
      parseCredentials({
        appSecret: '',
        verifyToken: '',
        pageId: '',
        pageToken: '',
      }),
    ).toThrow(Comment2dmConfigError);
    expect(
      checkCredentials({ appSecret: '', verifyToken: '', pageId: '', pageToken: '' }),
    ).toHaveLength(4);
  });

  it.each(['graph.facebook.com', 'graph.instagram.com'])('accepts host %s', (graphHost) => {
    expect(checkCredentials({ ...valid, graphHost })).toEqual([]);
  });

  it.each(['https://graph.facebook.com', 'graph.facebook.com/v1', 'user@evil.test', ''])(
    'rejects host %j',
    (graphHost) => {
      expect(checkCredentials({ ...valid, graphHost })).toEqual(['graph_host_invalid']);
    },
  );
});
