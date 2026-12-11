import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createComment2dm } from '../src/comment2dm.js';
import type { Rule } from '../src/types.js';
import { APP_SECRET, FakeClient, NOW, PAGE_ID, PAGE_TOKEN, VERIFY_TOKEN, commentPayload, messagePayload, sign } from './helpers.js';

const root = new URL('../', import.meta.url);
const readme = readFileSync(new URL('README.md', root), 'utf8');
const read = (name: string) => readFileSync(new URL(`examples/${name}`, root), 'utf8').trimEnd();

describe('README', () => {
  it.each(['express.ts', 'fetch.ts', 'queue.ts', 'rules.json'])('embeds examples/%s verbatim', (name) => {
    expect(readme).toContain(read(name));
  });

  it('runs the README rules end to end', async () => {
    const client = new FakeClient();
    const bot = createComment2dm({
      appSecret: APP_SECRET,
      verifyToken: VERIFY_TOKEN,
      pageId: PAGE_ID,
      pageToken: PAGE_TOKEN,
      rules: JSON.parse(read('rules.json')) as Rule[],
      client,
      clock: () => NOW,
    });
    const post = (payload: unknown) => {
      const body = JSON.stringify(payload);
      return bot.handleWebhook(body, sign(body));
    };

    await post(commentPayload({ text: 'Can I get the free guide?' }));
    await post(messagePayload({ text: 'Yes, send it', quickReplyPayload: 'GUIDE_YES' }));
    await post(commentPayload({ commentId: 'comment-9', userId: 'igsid-2', text: 'link', mediaId: '18000000000000001' }));
    await post(commentPayload({ commentId: 'comment-10', userId: 'igsid-3', text: 'link', mediaId: 'other-media' }));

    expect(client.sent.map((s) => s.type)).toEqual(['private_reply', 'comment_reply', 'message', 'private_reply']);
    expect(client.sent[2]).toMatchObject({ message: { text: 'Here it is: https://example.com/guide' } });
    expect(bot.rules.map((rule) => rule.id)).toEqual(['free-guide', 'link']);
  });
});
