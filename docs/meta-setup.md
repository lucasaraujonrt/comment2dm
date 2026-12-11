# Meta setup

comment2dm runs on your own Meta app. Nothing goes through a third-party service. Facts below were checked against developers.facebook.com in December 2026 unless marked otherwise; Meta changes these pages, so confirm in your App Dashboard.

## 1. Account

An Instagram professional account (Business or Creator). With Facebook Login it must be linked to a Facebook Page.

## 2. App and login flow

Create an app in the [Meta App Dashboard](https://developers.facebook.com/apps) and add the Instagram product. Pick one flow:

| Flow | `pageId` | `pageToken` | `graph.host` |
|---|---|---|---|
| Instagram API with Facebook Login | Facebook Page id | Page access token | `graph.facebook.com` (default) |
| Instagram API with Instagram Login | Instagram professional account id | Instagram user access token | `graph.instagram.com` |

## 3. Permissions

Meta's pages list slightly different sets for the same flow; request these and confirm in the dashboard.

- **Facebook Login:** `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, `pages_manage_metadata`, `pages_read_engagement`, `pages_show_list`. Meta's private-reply page also mentions `pages_messaging`, and `ads_management` or `ads_read` when the user has a Business Manager role on the Page.
- **Instagram Login:** `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages`.

## 4. Access level and App Review

With Standard Access the app only receives events from people with a role on the app (admins, developers, testers). Use that to test. To answer the public, request Advanced Access for the permissions above through App Review. Meta may also ask for Business Verification (not confirmed on the pages checked).

## 5. Webhook

1. Deploy your endpoint (see [deployment.md](deployment.md)). It must be HTTPS and answer the GET check.
2. In the dashboard, set the callback URL and the same `verifyToken` you pass to `createComment2dm`.
3. Subscribe the fields:
   - `comments`: new comments (required).
   - `messages`: DM replies and quick-reply taps (required for follow-ups).
   - `messaging_postbacks`: optional, for buttons that produce postbacks.
4. With Facebook Login, if no webhooks arrive, check that the Page is subscribed to the app (`POST /{page-id}/subscribed_apps`). This step comes from Messenger Platform practice and was not confirmed on the Instagram pages checked.

## 6. Token

Use a long-lived token. Short-lived user tokens expire in hours and every send will fail with a `GraphError` (HTTP 400 or 401).

## Graph API version

Default `v27.0` (latest at the time of writing). Pin another with `graph.apiVersion`.

## Meta's rules this library enforces or relies on

- One private reply per comment, within 7 days of the comment.
- After the private reply, you can only send more after the user answers, inside the 24-hour messaging window.
- Public replies only on top-level comments; not on hidden or live comments.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Verification fails in the dashboard | `verifyToken` mismatch, or the GET route is not wired to `handleVerify`. |
| Every POST gets 403 | Body was parsed before the signature check (use the raw body), or wrong `appSecret`. |
| No webhooks arrive | Fields not subscribed, Page not subscribed to the app, app in Standard Access and the commenter has no role, or the app is in development mode. |
| `ignored: no_matching_rule` on a comment that "matches" | `match` is `exact` but the comment has more words; use `contains`. |
| `ignored: own_account` | You commented from the business account itself. Test with another account. |
| `error` at `private_reply` | Inspect `error.code` / `error.subcode`. Common: expired token, missing permission, comment older than 7 days, comment already answered privately. |
| Follow-up never fires | `messages` field not subscribed, the reply matches no follow-up, or the 24h follow-up window passed. |
