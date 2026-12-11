/**
 * A small bounded retry for cloud writes.
 *
 * The Transfer Watch list is saved with a Firestore transaction. When the connection flaps (ERR_NETWORK_CHANGED,
 * HTTP/2 resets) or two devices write at nearly the same moment, the commit can be rejected with `failed-precondition`
 * or `aborted`. Re-running the transaction re-reads the document, so a second try normally succeeds, but the sync used
 * to report the failure after the first one. This tries again a couple of times, then gives up (never a loop).
 */

/** Firestore error codes that are normally transient. */
const RETRYABLE = new Set(['aborted', 'failed-precondition', 'unavailable', 'deadline-exceeded', 'internal', 'cancelled']);

export function cloudErrorCode(e: any): string {
  return String(e?.code ?? '').replace(/^firestore\//, '').toLowerCase();
}

export function isRetryableCloudError(e: any): boolean {
  const code = cloudErrorCode(e);
  if (code) return RETRYABLE.has(code);
  // no code: a dropped connection surfaces as a plain network error
  return /network|offline|failed to fetch|timeout|ERR_/i.test(String(e?.message ?? e ?? ''));
}

export async function retryAsync<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { delaysMs: number[]; shouldRetry?: (e: any) => boolean; sleep?: (ms: number) => Promise<void> }
): Promise<T> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const shouldRetry = opts.shouldRetry ?? isRetryableCloudError;
  let lastError: any;
  for (let attempt = 0; attempt <= opts.delaysMs.length; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      lastError = e;
      if (attempt >= opts.delaysMs.length || !shouldRetry(e)) throw e;
      await sleep(opts.delaysMs[attempt]);
    }
  }
  throw lastError;
}
