import { describe, expect, it } from 'vitest';
import { RuleValidationError, compileRules } from '../src/rules.js';
import type { Rule } from '../src/types.js';

describe('compileRules', () => {
  it('fills defaults and normalizes triggers', () => {
    expect(compileRules([{ triggers: [' Guide ', 'GUIDE', 'Guía'], dm: { text: 'Hi' } }])).toEqual([
      {
        id: 'guide',
        triggers: ['guide', 'guia'],
        match: 'exact',
        mediaIds: null,
        commentReply: null,
        dm: { text: 'Hi' },
        followUps: [],
      },
    ]);
  });

  it('keeps an explicit id, media ids, buttons and follow-ups', () => {
    const [rule] = compileRules([
      {
        id: 'spring-sale',
        triggers: ['sale'],
        match: 'contains',
        mediaIds: [' media-1 ', 'media-1', 'media-2'],
        commentReply: 'Sent you a DM!',
        dm: { text: 'Want the link?', buttons: [{ title: 'Yes', payload: 'YES' }, { title: 'No' }] },
        followUps: [{ triggers: ['YES'], dm: { text: 'Here it is' } }],
      },
    ]);
    expect(rule).toMatchObject({
      id: 'spring-sale',
      match: 'contains',
      mediaIds: ['media-1', 'media-2'],
      commentReply: 'Sent you a DM!',
      dm: { buttons: [{ title: 'Yes', payload: 'YES' }, { title: 'No' }] },
      followUps: [{ index: 0, triggers: ['yes'], match: 'exact', dm: { text: 'Here it is' } }],
    });
  });

  it('reports every problem at once', () => {
    const bad = [
      { triggers: [], dm: { text: '' } },
      { triggers: ['x'], match: 'fuzzy', mediaIds: [], dm: { text: 'ok', buttons: [{ title: '' }] } },
    ] as unknown as Rule[];
    try {
      compileRules(bad);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RuleValidationError);
      expect((error as RuleValidationError).problems).toEqual([
        'rules[0].triggers must be a non-empty array',
        'rules[0].id must be a non-empty string',
        'rules[0].dm.text must be a non-empty string',
        'rules[1].mediaIds must not be empty; omit it to match every post',
        'rules[1].match must be "exact" or "contains"',
        'rules[1].dm.buttons[0].title must be a non-empty string',
      ]);
    }
  });

  it('rejects numeric media ids and ids, which JSON rounds past 2^53', () => {
    const rules = JSON.parse(
      '[{"id":7,"triggers":["link"],"mediaIds":[18000000000000001,""],"dm":{"text":"x"}}]',
    ) as Rule[];
    expect(() => compileRules(rules)).toThrow(RuleValidationError);
    try {
      compileRules(rules);
    } catch (error) {
      expect((error as RuleValidationError).problems).toEqual([
        'rules[0].id must be a non-empty string',
        'rules[0].mediaIds[0] must be a non-empty string (quote numeric ids)',
        'rules[0].mediaIds[1] must be a non-empty string (quote numeric ids)',
      ]);
    }
  });

  it('rejects duplicate rule ids', () => {
    expect(() =>
      compileRules([
        { triggers: ['guide'], dm: { text: 'a' } },
        { triggers: ['Guide', 'other'], dm: { text: 'b' } },
      ]),
    ).toThrow(/used twice/);
  });

  it('accepts rules loaded from JSON', () => {
    const json = '[{"triggers":["guide"],"match":"contains","dm":{"text":"Hi"}}]';
    expect(compileRules(JSON.parse(json))[0]?.match).toBe('contains');
  });
});
