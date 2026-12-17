/**
 * Browser side of the ask route.
 *
 * Sends the question and the read-tool facts to the same-origin key proxy and
 * streams back OpenUI Lang. Any missing proxy, missing key, rate limit or
 * provider failure becomes replay mode, and `chooseView` swaps any live program
 * that fails validation for the code-built one, so the panel always renders.
 */

import { extractProgram, fallbackProgram, validateProgram } from './program.js';
import type { AskFacts } from './facts.js';

export const ASK_ROUTE = './api/ask';

export type ReplayReason = 'invalid_output' | 'no_key' | 'provider_unavailable' | 'proxy_unavailable' | 'rate_limited';

export type AskOutcome =
  | { mode: 'live'; program: string }
  | { mode: 'replay'; reason: Exclude<ReplayReason, 'invalid_output'> };

export type AskView =
  | { mode: 'live'; program: string }
  | { mode: 'replay'; reason: ReplayReason; program: string };

export interface RequestOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Called with the whole text received so far, after every chunk. */
  onText?: (text: string) => void;
}

const REPLAY_REASONS = new Set(['no_key', 'provider_unavailable']);

async function replayReason(response: Response): Promise<Exclude<ReplayReason, 'invalid_output'>> {
  if (response.status === 429) return 'rate_limited';
  try {
    const body = await response.json() as { reason?: unknown };
    if (typeof body.reason === 'string' && REPLAY_REASONS.has(body.reason)) {
      return body.reason as 'no_key' | 'provider_unavailable';
    }
  } catch {
    // A static host answers with HTML or nothing; that simply means no proxy.
  }
  return 'proxy_unavailable';
}

export async function requestProgram(question: string, facts: AskFacts, options: RequestOptions = {}): Promise<AskOutcome> {
  const fetcher = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetcher(ASK_ROUTE, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, facts }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { mode: 'replay', reason: 'proxy_unavailable' };
  }
  if (response.status !== 200 || response.headers.get('x-mode') !== 'live' || response.body === null) {
    return { mode: 'replay', reason: await replayReason(response) };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    options.onText?.(text);
  }
  text += decoder.decode();
  return { mode: 'live', program: text };
}

/** Keeps a live program only when it validates against these facts. */
export function chooseView(outcome: AskOutcome, facts: AskFacts): AskView {
  if (outcome.mode === 'replay') return { mode: 'replay', reason: outcome.reason, program: fallbackProgram(facts) };
  const program = extractProgram(outcome.program);
  if (validateProgram(program, facts).ok) return { mode: 'live', program };
  return { mode: 'replay', reason: 'invalid_output', program: fallbackProgram(facts) };
}
