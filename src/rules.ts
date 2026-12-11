import { normalizeKeyword } from './normalize.js';
import type {
  CompiledRule,
  FollowUp,
  MatchMode,
  Message,
  Rule,
} from './types.js';

const MATCH_MODES = new Set<MatchMode>(['exact', 'contains']);

export class RuleValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid comment2dm rules:\n- ${problems.join('\n- ')}`);
    this.name = 'RuleValidationError';
  }
}

function checkTriggers(
  triggers: unknown,
  where: string,
  problems: string[],
): string[] {
  if (!Array.isArray(triggers) || triggers.length === 0) {
    problems.push(`${where}.triggers must be a non-empty array`);
    return [];
  }
  const normalized: string[] = [];
  triggers.forEach((trigger, index) => {
    const value = typeof trigger === 'string' ? normalizeKeyword(trigger) : '';
    if (!value) {
      problems.push(`${where}.triggers[${index}] must be a non-empty string`);
    } else {
      normalized.push(value);
    }
  });
  return [...new Set(normalized)];
}

function checkMatch(
  match: unknown,
  where: string,
  problems: string[],
): MatchMode {
  if (match === undefined) return 'exact';
  if (MATCH_MODES.has(match as MatchMode)) return match as MatchMode;
  problems.push(`${where}.match must be "exact" or "contains"`);
  return 'exact';
}

function checkMessage(
  message: unknown,
  where: string,
  problems: string[],
): Message {
  const record = (message ?? {}) as Partial<Message>;
  if (typeof record.text !== 'string' || !record.text.trim()) {
    problems.push(`${where}.text must be a non-empty string`);
  }
  if (record.buttons !== undefined) {
    if (!Array.isArray(record.buttons)) {
      problems.push(`${where}.buttons must be an array`);
    } else {
      record.buttons.forEach((button, index) => {
        if (typeof button?.title !== 'string' || !button.title.trim()) {
          problems.push(`${where}.buttons[${index}].title must be a non-empty string`);
        }
        if (
          button?.payload !== undefined &&
          (typeof button.payload !== 'string' || !button.payload.trim())
        ) {
          problems.push(`${where}.buttons[${index}].payload must be a non-empty string`);
        }
      });
    }
  }
  return {
    text: typeof record.text === 'string' ? record.text : '',
    ...(Array.isArray(record.buttons) && record.buttons.length > 0
      ? {
          buttons: record.buttons.map((button) => ({
            title: button.title,
            ...(button.payload ? { payload: button.payload } : {}),
          })),
        }
      : {}),
  };
}

/**
 * Validates rules (for example loaded from JSON) and fills defaults.
 * Throws `RuleValidationError` listing every problem at once.
 */
export function compileRules(rules: readonly Rule[]): CompiledRule[] {
  const problems: string[] = [];
  if (!Array.isArray(rules)) {
    throw new RuleValidationError(['rules must be an array']);
  }

  const compiled = rules.map((rule, ruleIndex): CompiledRule => {
    const where = `rules[${ruleIndex}]`;
    const triggers = checkTriggers(rule?.triggers, where, problems);
    const rawId: unknown = rule?.id;
    const id =
      rawId === undefined
        ? (triggers[0] ?? '')
        : typeof rawId === 'string'
          ? rawId.trim()
          : '';
    if (!id) problems.push(`${where}.id must be a non-empty string`);

    let mediaIds: string[] | null = null;
    const rawMediaIds: unknown = rule?.mediaIds;
    if (rawMediaIds !== undefined) {
      if (!Array.isArray(rawMediaIds)) {
        problems.push(`${where}.mediaIds must be an array`);
      } else {
        // Strings only: Instagram ids exceed 2^53, so a JSON number is already
        // rounded to a different id by the time it gets here.
        rawMediaIds.forEach((id: unknown, index: number) => {
          if (typeof id !== 'string' || !id.trim()) {
            problems.push(`${where}.mediaIds[${index}] must be a non-empty string (quote numeric ids)`);
          }
        });
        const ids = [
          ...new Set(
            rawMediaIds
              .filter((id: unknown): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter(Boolean),
          ),
        ];
        mediaIds = ids;
        if (rawMediaIds.length === 0) {
          problems.push(`${where}.mediaIds must not be empty; omit it to match every post`);
        }
      }
    }

    let commentReply: string | null = null;
    if (rule?.commentReply !== undefined) {
      if (typeof rule.commentReply !== 'string' || !rule.commentReply.trim()) {
        problems.push(`${where}.commentReply must be a non-empty string`);
      } else {
        commentReply = rule.commentReply;
      }
    }

    const rawFollowUps: unknown = rule?.followUps;
    const followUps = Array.isArray(rawFollowUps)
      ? rawFollowUps.map((followUp: Partial<FollowUp> | undefined, index: number) => {
          const fwhere = `${where}.followUps[${index}]`;
          return {
            index,
            triggers: checkTriggers(followUp?.triggers, fwhere, problems),
            match: checkMatch(followUp?.match, fwhere, problems),
            dm: checkMessage(followUp?.dm, `${fwhere}.dm`, problems),
          };
        })
      : [];
    if (rawFollowUps !== undefined && !Array.isArray(rawFollowUps)) {
      problems.push(`${where}.followUps must be an array`);
    }

    return {
      id,
      triggers,
      match: checkMatch(rule?.match, where, problems),
      mediaIds,
      commentReply,
      dm: checkMessage(rule?.dm, `${where}.dm`, problems),
      followUps,
    };
  });

  const seen = new Set<string>();
  for (const rule of compiled) {
    if (rule.id && seen.has(rule.id)) {
      problems.push(`rule id "${rule.id}" is used twice; set a unique "id"`);
    }
    seen.add(rule.id);
  }

  if (problems.length > 0) throw new RuleValidationError(problems);
  return compiled;
}
