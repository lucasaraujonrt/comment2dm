/** How a trigger is compared with a comment or a DM reply. */
export type MatchMode = 'exact' | 'contains';

/** A quick-reply button. `payload` defaults to `title`. */
export type MessageButton = {
  title: string;
  payload?: string;
};

export type Message = {
  text: string;
  buttons?: MessageButton[];
};

/** A message sent when the user answers the first DM with one of `triggers`. */
export type FollowUp = {
  triggers: string[];
  match?: MatchMode;
  dm: Message;
};

/** One comment-to-DM automation. Plain JSON, safe to keep in a config file. */
export type Rule = {
  /** Stable id used for the per-user cap and for follow-ups. Defaults to the first trigger, normalized. */
  id?: string;
  triggers: string[];
  /** Default: `exact` (the whole comment must be the trigger). */
  match?: MatchMode;
  /** Only react on these media ids. Omit to react on every post. */
  mediaIds?: string[];
  /** Optional public reply posted under the comment after the DM is sent. */
  commentReply?: string;
  /** The private reply sent to the commenter. */
  dm: Message;
  followUps?: FollowUp[];
};

export type CompiledFollowUp = {
  index: number;
  triggers: string[];
  match: MatchMode;
  dm: Message;
};

export type CompiledRule = {
  id: string;
  triggers: string[];
  match: MatchMode;
  mediaIds: string[] | null;
  commentReply: string | null;
  dm: Message;
  followUps: CompiledFollowUp[];
};

/** A new comment on one of the account's posts. */
export type CommentEvent = {
  kind: 'comment';
  /** The account that received the webhook (`entry.id`), when Meta sends it. */
  accountId: string | null;
  userId: string;
  username?: string;
  mediaId: string;
  commentId: string;
  text: string;
  /**
   * Epoch milliseconds from `entry.time`, the time Meta sent the notification
   * (not exactly when the comment was written). `null` when absent.
   * Events are plain JSON, so they can go through a queue unchanged.
   */
  receivedAtMs: number | null;
};

/** A DM (text, quick reply or postback) sent to the account. */
export type MessageEvent = {
  kind: 'message';
  accountId: string | null;
  userId: string;
  text: string;
};

export type WebhookEvent = CommentEvent | MessageEvent;

/** One conversation opened by a rule for one user. */
export type Thread = {
  userId: string;
  ruleId: string;
  mediaId: string;
  commentId: string;
  /** When the private reply for the current comment was sent. */
  initialDmAt: Date;
  /** When the last message to this user (DM or follow-up) was claimed. */
  lastSentAt: Date;
  /** Indexes of follow-ups already sent in this thread. */
  sentFollowUps: number[];
};
