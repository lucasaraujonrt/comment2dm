import { describe, expect, it } from 'vitest';
import { matchesTrigger, normalizeKeyword } from '../src/normalize.js';

describe('normalizeKeyword', () => {
  it('trims, lowercases and strips diacritics', () => {
    expect(normalizeKeyword('  CAFÉ ')).toBe('cafe');
    expect(normalizeKeyword('Ação')).toBe('acao');
  });
});

describe('matchesTrigger', () => {
  it('exact compares the whole comment', () => {
    expect(matchesTrigger(' Guide ', 'guide', 'exact')).toBe(true);
    expect(matchesTrigger('send the guide', 'guide', 'exact')).toBe(false);
  });

  it('contains matches whole words and phrases', () => {
    expect(matchesTrigger('Send me the GUIDE please', 'guide', 'contains')).toBe(true);
    expect(matchesTrigger('guide!', 'guide', 'contains')).toBe(true);
    expect(matchesTrigger('I want the free guide', 'free guide', 'contains')).toBe(true);
    expect(matchesTrigger('guidebook', 'guide', 'contains')).toBe(false);
    expect(matchesTrigger('is it pro?', 'pro', 'contains')).toBe(true);
    expect(matchesTrigger('problem', 'pro', 'contains')).toBe(false);
  });

  it('ignores accents on both sides', () => {
    expect(matchesTrigger('quero o PREÇO', 'preco', 'contains')).toBe(true);
  });

  it('treats regex characters literally', () => {
    expect(matchesTrigger('price $9.99', '$9.99', 'contains')).toBe(true);
    expect(matchesTrigger('price $9x99', '$9.99', 'contains')).toBe(false);
  });

  it('never matches an empty trigger', () => {
    expect(matchesTrigger('anything', '  ', 'contains')).toBe(false);
  });
});
