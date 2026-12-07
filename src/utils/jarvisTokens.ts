/**
 * Reply-length budget for Jarvis calls.
 *
 * Callers pass `maxTokens` meaning "about how long the answer should be" (450, 700...). Sent to OpenRouter as a hard
 * `max_tokens` that is far too tight for a reasoning model ("thinking" model): its hidden thinking counts against the
 * same limit, so it can use the whole budget before writing a word and the reply comes back EMPTY with
 * finish_reason "length". Short answers are asked for in the prompts; the limit is only there to stop a runaway
 * reply, so it gets headroom, and an empty reply cut off by length is retried once with the maximum.
 *
 * The server handler (scripts/coach-chat-handler.txt) applies the same numbers; keep them in step.
 */
export const MAX_REPLY_BUDGET = 8000;
export const MIN_REPLY_BUDGET = 2000;
export const BUDGET_HEADROOM = 4;

/** The max_tokens to send for a caller's `maxTokens` hint, or undefined for no limit. */
export function replyBudget(requested?: number | null): number | undefined {
  const r = Math.floor(Number(requested));
  if (!(r > 0)) return undefined;
  return Math.min(MAX_REPLY_BUDGET, Math.max(r * BUDGET_HEADROOM, MIN_REPLY_BUDGET));
}

/** The reply text of a chat completion (string or array-of-parts content). */
export function completionText(data: any): string {
  const c = data?.choices?.[0]?.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p: any) => (typeof p === 'string' ? p : p?.text || '')).join('');
  return '';
}

/** True when the reply is empty because the token budget ran out (typically a reasoning model spent it thinking). */
export function cutOffByLength(data: any): boolean {
  return !data?.error && !completionText(data) && data?.choices?.[0]?.finish_reason === 'length';
}

/** A message for an empty reply that says why, when we can tell. */
export function describeEmptyReply(data: any): string {
  const choice = data?.choices?.[0];
  const finish = choice?.finish_reason;
  const msg = choice?.message;
  const thinking =
    !!msg?.reasoning ||
    (Array.isArray(msg?.reasoning_details) && msg.reasoning_details.length > 0) ||
    Number(data?.usage?.completion_tokens_details?.reasoning_tokens) > 0;
  if (finish === 'length') {
    return (
      `OpenRouter returned an empty reply (finish reason: length). The model used its whole reply budget ` +
      `${thinking ? 'thinking before it answered (it is a reasoning model)' : 'before writing anything'}. ` +
      `Pick a non-reasoning model in Jarvis Settings, such as a Claude Sonnet.`
    );
  }
  return `OpenRouter returned an empty reply${finish ? ` (finish reason: ${finish})` : ''}. Try another model in Jarvis Settings.`;
}
