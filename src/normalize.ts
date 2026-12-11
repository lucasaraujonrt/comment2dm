import type { MatchMode } from './types.js';

/** Trim, lowercase and strip diacritics: " Café " -> "cafe". */
export function normalizeKeyword(text: string): string {
  return text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `exact`: the whole text equals the trigger.
 * `contains`: the trigger appears as a whole word or phrase, so "pro" matches
 * "is it pro?" but not "problem". Both sides are normalized first.
 */
export function matchesTrigger(
  text: string,
  trigger: string,
  mode: MatchMode,
): boolean {
  const haystack = normalizeKeyword(text);
  const needle = normalizeKeyword(trigger);
  if (!needle) return false;
  if (mode === 'exact') return haystack === needle;
  const pattern = new RegExp(
    `(?:^|[^\\p{L}\\p{N}_])${escapeRegExp(needle)}(?=$|[^\\p{L}\\p{N}_])`,
    'u',
  );
  return pattern.test(haystack);
}

export function matchesAny(
  text: string,
  triggers: readonly string[],
  mode: MatchMode,
): boolean {
  return triggers.some((trigger) => matchesTrigger(text, trigger, mode));
}
