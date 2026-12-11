import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { ERROR_STEPS } from '../src/comment2dm.js';
import { CONFIG_PROBLEMS } from '../src/config.js';
import { IGNORE_REASONS } from '../src/decide.js';
import { compileRules } from '../src/rules.js';
import type { Rule } from '../src/types.js';
// @ts-expect-error plain .mjs script without types
import { buildLlmsFull } from '../scripts/build-llms.mjs';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const docs = readdirSync(new URL('docs/', root))
  .filter((name) => name.endsWith('.md'))
  .map((name) => `docs/${name}`);
const markdownFiles = ['README.md', 'AGENTS.md', 'llms.txt', 'llms-full.txt', ...docs];

const ajv = new Ajv2020({ allErrors: true });
const validate = ajv.compile(JSON.parse(read('schema/rules.schema.json')));

function jsonBlocks(markdown: string): unknown[] {
  return [...markdown.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]!));
}

describe('docs', () => {
  it('llms-full.txt is up to date', () => {
    expect(read('llms-full.txt'), 'run `pnpm docs:llms`').toBe(buildLlmsFull());
  });

  it.each(markdownFiles)('%s has no broken relative links', (file) => {
    const base = new URL(file, root);
    const links = [...read(file).matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
      .map((match) => match[1]!)
      .filter((link) => !/^[a-z]+:/i.test(link));
    for (const link of links) {
      expect(existsSync(new URL(link, base)), `${file} -> ${link}`).toBe(true);
    }
  });

  it.each([
    ['ignore reason', IGNORE_REASONS],
    ['error step', ERROR_STEPS],
    ['config problem', CONFIG_PROBLEMS],
  ] as const)('documents every %s in docs/api.md', (_, values) => {
    const api = read('docs/api.md');
    for (const value of values) expect(api, value).toContain(`\`${value}\``);
  });

  it.each(['main.ts', 'comment2dm.token.ts', 'comment2dm.module.ts', 'meta-webhook.controller.ts'])(
    'docs/nestjs.md embeds examples/nestjs/%s verbatim',
    (name) => {
      expect(read('docs/nestjs.md')).toContain(read(`examples/nestjs/${name}`).trimEnd());
    },
  );
});

describe('rules JSON Schema', () => {
  const samples: Array<[string, unknown]> = [
    ['examples/rules.json', JSON.parse(read('examples/rules.json'))],
    ...jsonBlocks(read('docs/rules.md'))
      .filter(Array.isArray)
      .map((rules, i): [string, unknown] => [`docs/rules.md block ${i}`, rules]),
  ];

  it.each(samples)('accepts %s, and so does compileRules', (_, rules) => {
    expect(validate(rules), ajv.errorsText(validate.errors)).toBe(true);
    expect(() => compileRules(rules as Rule[])).not.toThrow();
  });

  it.each([
    ['missing dm', [{ triggers: ['x'] }]],
    ['empty triggers', [{ triggers: [], dm: { text: 'x' } }]],
    ['blank text', [{ triggers: ['x'], dm: { text: '  ' } }]],
    ['bad match', [{ triggers: ['x'], match: 'fuzzy', dm: { text: 'x' } }]],
    ['empty mediaIds', [{ triggers: ['x'], mediaIds: [], dm: { text: 'x' } }]],
    ['numeric media id', [{ triggers: ['x'], mediaIds: [18000000000000001], dm: { text: 'x' } }]],
    ['numeric rule id', [{ id: 7, triggers: ['x'], dm: { text: 'x' } }]],
    ['button without title', [{ triggers: ['x'], dm: { text: 'x', buttons: [{ payload: 'P' }] } }]],
    ['follow-up without dm', [{ triggers: ['x'], dm: { text: 'x' }, followUps: [{ triggers: ['y'] }] }]],
  ])('rejects %s, and so does compileRules', (_, rules) => {
    expect(validate(rules)).toBe(false);
    expect(() => compileRules(rules as Rule[])).toThrow();
  });
});
