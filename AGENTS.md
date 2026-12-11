# AGENTS.md

Guidance for AI coding agents that use or change comment2dm. Humans: see README.md.

## What this is

A TypeScript library (ESM, Node >= 18.17, zero runtime dependencies) that turns Instagram comments into DMs through Meta's Graph API. Users bring their own Meta app. Read [llms.txt](llms.txt) for the doc map, or [llms-full.txt](llms-full.txt) for everything in one file.

## Integrating it into an app

1. Pick the HTTP integration: [Express](examples/express.ts), [fetch-style](examples/fetch.ts) (Next.js, Hono, Workers, Bun, Deno), [NestJS](docs/nestjs.md), or [queue](examples/queue.ts).
2. Write rules as JSON and validate them against [schema/rules.schema.json](schema/rules.schema.json). See [docs/rules.md](docs/rules.md).
3. Credentials come from env vars; never hardcode tokens. Required: app secret, verify token, page id, page token.
4. The webhook POST must receive the **raw body**; parsing JSON first breaks the signature check.
5. Handle `EventResult`s: log `error` results; never retry `ignored` ones. See [docs/api.md](docs/api.md).
6. More than one instance or serverless: implement a shared `ThreadStore` ([docs/storage.md](docs/storage.md)).
7. Meta app setup (permissions, webhook fields, App Review) is in [docs/meta-setup.md](docs/meta-setup.md). The user has to do the dashboard steps; you cannot.

## Commands

```sh
pnpm install
pnpm test        # vitest, all tests
pnpm typecheck   # tsc for src/test/examples, plus the NestJS example config
pnpm build       # emits dist/
pnpm docs:llms   # regenerates llms-full.txt; a test fails if it is stale
```

## Layout

| Path | Role |
|---|---|
| `src/comment2dm.ts` | `createComment2dm`: wiring, claim → send → release, results. |
| `src/decide.ts` | Pure decisions (`decideComment`, `decideMessage`). No I/O, time passed in. |
| `src/ingress.ts` | Webhook JSON → `WebhookEvent[]`. Never throws. |
| `src/rules.ts` | Rule validation and defaults. |
| `src/normalize.ts` | Keyword normalization and `exact`/`contains` matching. |
| `src/store.ts` | `ThreadStore` contract and `InMemoryThreadStore`. |
| `src/graph-client.ts` | Graph API transport, one retry on rate limits. |
| `src/signature.ts` | `X-Hub-Signature-256` check. |
| `src/adapters/` | Express and fetch handlers. |
| `schema/rules.schema.json` | JSON Schema for rules. |
| `docs/` | Reference docs (source of truth for behavior descriptions). |
| `examples/` | Typechecked examples; README and docs embed them verbatim. |

## Invariants (tests enforce most of these)

- No runtime dependencies and no framework imports in `src/`.
- `processEvent` and `handleWebhook` never throw; failures are `outcome: 'error'` with a `step`.
- Events are JSON-safe (no `Date`, no class instances).
- A failed Graph send releases its claim; a failed public comment reply does not (the DM already went out).
- `IGNORE_REASONS`, `ERROR_STEPS`, `CONFIG_PROBLEMS` are the single lists of those values, and each value is documented in `docs/api.md`.
- README and docs embed files from `examples/` verbatim; edit the example, then copy it.
- The rules JSON Schema and `compileRules` must agree on the examples.
- Never put a real account id, token or customer handle in tests or docs. Use the fakes in `test/helpers.ts`.
- The package name and docs never use "Instagram" or "IG" as a product name (Meta brand rules); "for Instagram" as a description is fine.

## Changing things

- **New rule field:** `src/types.ts` → `src/rules.ts` (validate + default) → `schema/rules.schema.json` → `docs/rules.md` → tests → `pnpm docs:llms`.
- **New ignore reason or error step:** add it to the const list, handle it, document it in `docs/api.md`.
- **Meta facts** (API version, permissions, windows) were checked against developers.facebook.com in December 2026. Re-check before changing them; do not guess.
