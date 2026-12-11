# Rules

A rule says: when someone comments one of these keywords, DM them this. Rules are plain JSON. A JSON Schema ships at `comment2dm/schema/rules.schema.json` (also `schema/rules.schema.json` in the repo) for editors, admin UIs and agents.

Point an editor at the installed copy, for example in VS Code `settings.json`:

```jsonc
"json.schemas": [
  { "fileMatch": ["rules.json"], "url": "./node_modules/comment2dm/schema/rules.schema.json" }
]
```

Or validate with any JSON Schema validator (for example Ajv, draft 2020-12) before calling `createComment2dm`. The schema's `$id` is an identifier; it only resolves on unpkg once the package is published.

## Fields

| Field | Required | Meaning |
|---|---|---|
| `id` | no | Stable id for the 24h cap and follow-ups. Defaults to the first trigger, normalized. Must be unique. Set it explicitly if you might edit the triggers later; changing an id resets the cap and orphans open follow-ups (`rule_removed`). |
| `triggers` | yes | Keywords, at least one. |
| `match` | no | `exact` (default) or `contains`. |
| `mediaIds` | no | Only react on these posts. Omit to react on every post. An empty array is an error. |
| `commentReply` | no | Public reply under the comment, posted after the DM succeeds. |
| `dm` | yes | `{ text, buttons? }`, the private reply. |
| `followUps` | no | `[{ triggers, match?, dm }]`. |

`dm.buttons` are quick replies: `{ title, payload? }`. The payload defaults to the title. A tap sends the payload back, so follow-up triggers should list payloads.

## Matching

Both sides are normalized first: trimmed, lowercased, accents stripped (`" Café "` → `cafe`).

- `exact`: the whole comment equals a trigger. `GUIDE` and ` guide ` match `guide`; `send the guide` does not.
- `contains`: a trigger appears as a whole word or phrase. `guide` matches `send me the guide!`, not `guidebook`. Multi-word triggers work (`free guide`). Regex characters are literal.

Rules are checked in array order; the first match wins. A rule with `mediaIds` is skipped for other posts, so a later general rule can still match.

## Follow-ups

When the user answers the first DM, their text (or the tapped payload) is compared with the follow-ups of the rule that DMed them, in order. The first follow-up that matches and has not been sent in this conversation goes out. Each follow-up is sent at most once per conversation; a new comment that passes the cap starts a new conversation.

Follow-ups only fire within `windows.followUpWindowMs` (24h) of the last message we sent. Messages that match nothing are ignored (`no_matching_follow_up`), so a human can take over the chat.

## Validation

`compileRules(rules)` (called by `createComment2dm`) throws `RuleValidationError` with a `problems: string[]` list, for example:

```
rules[0].triggers must be a non-empty array
rules[1].match must be "exact" or "contains"
rule id "guide" is used twice; set a unique "id"
```

It also catches what the JSON Schema cannot: two triggers that normalize to the same id across rules.

## Examples

Keyword that only works on one Reel, no buttons:

```json
[{ "triggers": ["LINK"], "mediaIds": ["18000000000000001"], "dm": { "text": "Here you go: https://example.com" } }]
```

Two-step flow with a public reply:

```json
[
  {
    "id": "free-guide",
    "triggers": ["guide"],
    "match": "contains",
    "commentReply": "Sent it to your DMs!",
    "dm": { "text": "Want the free guide?", "buttons": [{ "title": "Yes", "payload": "GUIDE_YES" }] },
    "followUps": [{ "triggers": ["GUIDE_YES", "yes"], "dm": { "text": "Here it is: https://example.com/guide" } }]
  }
]
```
