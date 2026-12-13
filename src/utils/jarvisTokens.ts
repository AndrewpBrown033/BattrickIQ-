/**
 * Reply-length budget for Jarvis calls.
 *
 * Callers pass `maxTokens` meaning "about how long the answer should be" (450, 700...). Sent to OpenRouter as a hard
 * `max_tokens` that is far too tight for a reasoning model ("thinking" model): its hidden thinking counts against the
 * same limit, so it can use the whole budget before writing a word and the reply comes back EMPTY with
 * finish_reason "length". Short answers are asked for in the prompts; the limit is only there to stop a runaway
 * reply, so it gets headroom, and an empty reply cut off by length is retried once with the maximum.
 *
 * The SERVER (scripts/coach-chat-handler.txt) applies this policy for the server route; the browser's direct route
 * applies it itself. The browser sends the caller's raw hint to the server so the policy is applied once, not twice.
 */
export const MAX_REPLY_BUDGET = 8000;
/** No hint (or a small one): never less than this. Matches the server floor (COACH_MIN_TOKENS). */
export const MIN_REPLY_BUDGET = 2500;
export const BUDGET_HEADROOM = 2;

/**
 * The max_tokens to send. A cap is ALWAYS set (a runaway reply is cut off), but never tighter than MIN_REPLY_BUDGET:
 * hint x2, at least 2,500, at most 8,000. So 450 -> 2,500, 1,500 -> 3,000, 2,000 -> 4,000, no hint -> 2,500.
 */
export function replyBudget(requested?: number | null): number {
  const r = Math.floor(Number(requested));
  const wanted = r > 0 ? r * BUDGET_HEADROOM : MIN_REPLY_BUDGET;
  return Math.min(MAX_REPLY_BUDGET, Math.max(wanted, MIN_REPLY_BUDGET));
}

/** The reply text of a chat completion (string or array-of-parts content). */
export function completionText(data: any): string {
  const c = data?.choices?.[0]?.message?.content;
  if (typeof c === 'string' && c) return c;
  if (Array.isArray(c)) {
    const joined = c.map((p: any) => (typeof p === 'string' ? p : p?.text || '')).join('');
    if (joined) return joined;
  }
  // a model refusal (or the legacy `text` field) is an answer the model gave; hidden reasoning is deliberately NOT used
  const alt = data?.choices?.[0]?.message?.refusal || data?.choices?.[0]?.text;
  return typeof alt === 'string' ? alt : '';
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
