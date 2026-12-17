import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTripStore } from '../src/state.js';
import { createTravelTools } from '../src/tools.js';
import { collectFacts } from '../src/app/openui/facts.js';
import { createAskMiddleware } from './ask-proxy.js';
import type { AddressInfo } from 'node:net';
import type { Mock } from 'vitest';
import type { AskProxyOptions } from './ask-proxy.js';

const KEY = 'test-key-not-real';
const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

async function start(options: AskProxyOptions): Promise<string> {
  const middleware = createAskMiddleware(options);
  const server = createServer((req, res) => {
    middleware(req, res, () => {
      res.statusCode = 404;
      res.end('not here');
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function body(question = 'Cheapest flight to Tokyo'): Promise<string> {
  const facts = await collectFacts(createTravelTools(createTripStore()), 'Cheapest flight to Tokyo');
  return JSON.stringify({ question, facts });
}

function post(url: string, payload: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${url}/api/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: payload,
  });
}

function sseProvider(chunks: readonly string[]): Mock<typeof fetch> {
  return vi.fn<typeof fetch>(async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
}

describe('ask proxy', () => {
  it('leaves other routes and methods to the next handler', async () => {
    const url = await start({});
    expect((await fetch(`${url}/api/ask`)).status).toBe(404);
    expect((await fetch(`${url}/api/other`, { method: 'POST' })).status).toBe(404);
  });

  it('refuses cross-site requests and non-JSON bodies', async () => {
    const url = await start({ apiKey: KEY, model: 'm', fetch: sseProvider([]) });
    expect((await post(url, await body(), { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post(url, await body(), { 'content-type': 'text/plain' })).status).toBe(415);
  });

  it('rejects a malformed body, a long question and an oversized request', async () => {
    const url = await start({ apiKey: KEY, model: 'm', fetch: sseProvider([]) });
    expect((await post(url, '{"question":"hi"}')).status).toBe(400);
    expect((await post(url, '{not json')).status).toBe(400);
    expect((await post(url, await body('x'.repeat(501)))).status).toBe(400);
    expect((await post(url, JSON.stringify({ question: 'q', pad: 'x'.repeat(70_000) }))).status).toBe(413);
  });

  it('tells the browser to use replay when no key is configured', async () => {
    const provider = sseProvider([]);
    const url = await start({ fetch: provider });
    const response = await post(url, await body());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ mode: 'replay', reason: 'no_key' });
    expect(provider).not.toHaveBeenCalled();
  });

  it('streams the model text through with live headers and never returns the key', async () => {
    const provider = sseProvider(['root = Plan("Flights", [m])\n', 'm = BudgetMeter()']);
    const url = await start({ apiKey: KEY, model: 'model-x', baseUrl: 'https://provider.invalid/v1/', fetch: provider });
    const response = await post(url, await body());
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('x-mode')).toBe('live');
    expect(response.headers.get('x-facts-digest')).toMatch(/^[0-9a-f]{64}$/);
    expect(text).toBe('root = Plan("Flights", [m])\nm = BudgetMeter()');
    expect(text).not.toContain(KEY);

    const [target, init] = provider.mock.calls[0] as [string, RequestInit];
    expect(target).toBe('https://provider.invalid/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
    const sent = JSON.parse(String(init.body)) as { model: string; stream: boolean; messages: { role: string; content: string }[] };
    expect(sent.model).toBe('model-x');
    expect(sent.stream).toBe(true);
    expect(sent.messages[0]?.content).toContain('@ReviewChange(changeId)');
    expect(sent.messages[1]?.content).toContain('<untrusted>Cheapest flight to Tokyo</untrusted>');
  });

  it('stops streaming once the program passes the size bound', async () => {
    const url = await start({ apiKey: KEY, model: 'm', fetch: sseProvider(['a'.repeat(9_000), 'b'.repeat(9_000)]) });
    const text = await (await post(url, await body())).text();
    expect(text.length).toBeLessThanOrEqual(12_000);
  });

  it('reports a provider failure as replay', async () => {
    const url = await start({ apiKey: KEY, model: 'm', fetch: vi.fn<typeof fetch>(async () => new Response('boom', { status: 500 })) });
    const response = await post(url, await body());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ mode: 'replay', reason: 'provider_unavailable' });
  });

  it('limits how often the model can be asked', async () => {
    const url = await start({ apiKey: KEY, model: 'm', fetch: sseProvider(['x']), maxRequestsPerMinute: 1 });
    expect((await post(url, await body())).status).toBe(200);
    expect((await post(url, await body())).status).toBe(429);
  });
});
