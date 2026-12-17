import { describe, expect, it, vi } from 'vitest';
import { createTripStore } from '../../state.js';
import { createTravelTools } from '../../tools.js';
import { chooseView, requestProgram } from './ask-client.js';
import { collectFacts } from './facts.js';
import { fallbackProgram } from './program.js';
import type { AskFacts } from './facts.js';

const QUESTION = 'Am I over budget?';

async function facts(): Promise<AskFacts> {
  return collectFacts(createTravelTools(createTripStore()), QUESTION);
}

function streamed(chunks: readonly string[]): typeof fetch {
  return vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  }), { status: 200, headers: { 'x-mode': 'live' } })) as unknown as typeof fetch;
}

describe('requestProgram', () => {
  it('posts the question and facts and reports each streamed chunk', async () => {
    const fetcher = streamed(['root = Plan("Budget", [m])\n', 'm = BudgetMeter()']);
    const seen: string[] = [];
    const outcome = await requestProgram(QUESTION, await facts(), { fetch: fetcher, onText: (text) => seen.push(text) });

    expect(outcome).toEqual({ mode: 'live', program: 'root = Plan("Budget", [m])\nm = BudgetMeter()' });
    expect(seen).toEqual(['root = Plan("Budget", [m])\n', 'root = Plan("Budget", [m])\nm = BudgetMeter()']);
    const [url, init] = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('./api/ask');
    expect(JSON.parse(String(init.body))).toMatchObject({ question: QUESTION, facts: { revision: 1 } });
  });

  it('uses replay when the proxy has no key', async () => {
    const fetcher = vi.fn(async () => Response.json({ mode: 'replay', reason: 'no_key' }, { status: 503 }));
    expect(await requestProgram(QUESTION, await facts(), { fetch: fetcher as unknown as typeof fetch }))
      .toEqual({ mode: 'replay', reason: 'no_key' });
  });

  it('uses replay when the page has no proxy at all', async () => {
    const fetcher = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect(await requestProgram(QUESTION, await facts(), { fetch: fetcher as unknown as typeof fetch }))
      .toEqual({ mode: 'replay', reason: 'proxy_unavailable' });
  });

  it('uses replay on a rate limit or an unexpected status', async () => {
    const limited = vi.fn(async () => new Response('slow down', { status: 429 }));
    expect(await requestProgram(QUESTION, await facts(), { fetch: limited as unknown as typeof fetch }))
      .toEqual({ mode: 'replay', reason: 'rate_limited' });
    const missing = vi.fn(async () => new Response('nope', { status: 404 }));
    expect(await requestProgram(QUESTION, await facts(), { fetch: missing as unknown as typeof fetch }))
      .toEqual({ mode: 'replay', reason: 'proxy_unavailable' });
  });
});

describe('chooseView', () => {
  it('keeps a valid live program', async () => {
    const view = chooseView({ mode: 'live', program: 'root = Plan("Budget check", [m])\nm = BudgetMeter()' }, await facts());
    expect(view).toEqual({ mode: 'live', program: 'root = Plan("Budget check", [m])\nm = BudgetMeter()' });
  });

  it('replaces an invalid live program with the code-built one and says why', async () => {
    const current = await facts();
    expect(chooseView({ mode: 'live', program: 'root = Plan("x", [b])\nb = Button("Book")' }, current))
      .toEqual({ mode: 'replay', reason: 'invalid_output', program: fallbackProgram(current) });
  });

  it('uses the code-built program in replay mode', async () => {
    const current = await facts();
    expect(chooseView({ mode: 'replay', reason: 'no_key' }, current))
      .toEqual({ mode: 'replay', reason: 'no_key', program: fallbackProgram(current) });
  });
});
