/** Every problem `checkCredentials` can report. Documented in docs/api.md. */
export const CONFIG_PROBLEMS = [
  'app_secret_empty',
  'verify_token_empty',
  'page_id_empty',
  'page_token_empty',
  'graph_host_invalid',
] as const;

export type ConfigProblem = (typeof CONFIG_PROBLEMS)[number];

export class Comment2dmConfigError extends Error {
  constructor(readonly problems: ConfigProblem[]) {
    super(`Invalid comment2dm config: ${problems.join(', ')}`);
    this.name = 'Comment2dmConfigError';
  }
}

export type CredentialsInput = {
  appSecret: string | undefined;
  verifyToken: string | undefined;
  pageId: string | undefined;
  pageToken: string | undefined;
  graphHost?: string | undefined;
};

export type Credentials = {
  appSecret: string;
  verifyToken: string;
  pageId: string;
  pageToken: string;
};

/**
 * Lists every missing or invalid credential. Values are trimmed, so a
 * whitespace-only env var counts as empty.
 */
export function checkCredentials(input: CredentialsInput): ConfigProblem[] {
  const problems: ConfigProblem[] = [];
  if (!input.appSecret?.trim()) problems.push('app_secret_empty');
  if (!input.verifyToken?.trim()) problems.push('verify_token_empty');
  if (!input.pageId?.trim()) problems.push('page_id_empty');
  if (!input.pageToken?.trim()) problems.push('page_token_empty');
  if (input.graphHost !== undefined && !isBareHost(input.graphHost)) {
    problems.push('graph_host_invalid');
  }
  return problems;
}

export function parseCredentials(input: CredentialsInput): Credentials {
  const problems = checkCredentials(input);
  if (problems.length > 0) throw new Comment2dmConfigError(problems);
  return {
    appSecret: input.appSecret!.trim(),
    verifyToken: input.verifyToken!.trim(),
    pageId: input.pageId!.trim(),
    pageToken: input.pageToken!.trim(),
  };
}

/** A hostname such as `graph.facebook.com`, without scheme, path or credentials. */
function isBareHost(host: string): boolean {
  const trimmed = host.trim();
  if (!trimmed || /[/:@?#\s]/.test(trimmed)) return false;
  try {
    return new URL(`https://${trimmed}`).hostname === trimmed.toLowerCase();
  } catch {
    return false;
  }
}
