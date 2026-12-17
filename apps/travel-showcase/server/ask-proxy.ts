/**
 * Key proxy for the OpenUI panel: `POST /api/ask`.
 *
 * The whole showcase runs in the browser, so this is the only server code. It
 * exists to keep the model key off the page. It accepts the question plus the
 * facts the browser read from its own read tools, asks an OpenAI-compatible
 * endpoint (Thesys by default) for OpenUI Lang, and streams the text back.
 * It never touches trip state: it cannot stage, book or change anything, and
 * the browser validates every program before rendering it.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { askFactsSchema, MAX_QUESTION_CHARS } from '../src/app/openui/facts.js';
import { MAX_PROGRAM_CHARS, buildUserMessage, systemPrompt } from '../src/app/openui/program.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const ASK_PATH = '/api/ask';
export const DEFAULT_BASE_URL = 'https://api.thesys.dev/v1';
const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_REQUESTS_PER_MINUTE = 12;
const MINUTE_MS = 60_000;

export interface AskProxyOptions {
  apiKey?: string | undefined;
  model?: string | undefined;
  baseUrl?: string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxRequestsPerMinute?: number;
  now?: () => number;
}

export type AskMiddleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

const requestSchema = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
  facts: askFactsSchema,
}).strict();

function sendJson(res: ServerResponse, status: number, body: Record<string, string>): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Reads the body with a byte cap. An oversized body is drained and reported, not buffered. */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on('end', () => resolve(size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Pulls `choices[0].delta.content` out of each OpenAI-style server-sent event. */
function* deltas(buffer: { text: string }, chunk: string): Generator<string | null> {
  buffer.text += chunk;
  const lines = buffer.text.split('\n');
  buffer.text = lines.pop() ?? '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') {
      yield null;
      return;
    }
    try {
      const parsed = JSON.parse(payload) as { choices?: { delta?: { content?: unknown } }[] };
      const content = parsed.choices?.[0]?.delta?.content;
      if (typeof content === 'string' && content !== '') yield content;
    } catch {
      // Keep-alive comments and malformed events carry no program text.
    }
  }
}

function createLimiter(perMinute: number, now: () => number): () => boolean {
  let recent: number[] = [];
  return () => {
    const time = now();
    recent = recent.filter((stamp) => time - stamp < MINUTE_MS);
    if (recent.length >= perMinute) return false;
    recent = [...recent, time];
    return true;
  };
}

async function streamProgram(
  options: AskProxyOptions & { apiKey: string; model: string },
  request: z.infer<typeof requestSchema>,
  res: ServerResponse,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  try {
    let upstream: Response;
    try {
      upstream = await (options.fetch ?? fetch)(`${(options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
        body: JSON.stringify({
          model: options.model,
          stream: true,
          messages: [
            { role: 'system', content: systemPrompt() },
            { role: 'user', content: buildUserMessage(request.question, request.facts) },
          ],
        }),
        signal: controller.signal,
      });
    } catch {
      upstream = new Response(null, { status: 599 });
    }
    if (!upstream.ok || upstream.body === null) {
      sendJson(res, 502, { mode: 'replay', reason: 'provider_unavailable' });
      return;
    }

    res.statusCode = 200;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-mode', 'live');
    res.setHeader('x-facts-digest', createHash('sha256').update(JSON.stringify(request.facts)).digest('hex'));

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    const buffer = { text: '' };
    let sent = 0;
    reading: for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const delta of deltas(buffer, decoder.decode(value, { stream: true }))) {
        if (delta === null) break reading;
        const piece = delta.slice(0, MAX_PROGRAM_CHARS - sent);
        if (piece !== '') res.write(piece);
        sent += piece.length;
        if (sent >= MAX_PROGRAM_CHARS) break reading;
      }
    }
    controller.abort();
    res.end();
  } catch {
    // A stream cut short leaves an incomplete program; the browser falls back.
    if (res.headersSent) res.end();
    else sendJson(res, 502, { mode: 'replay', reason: 'provider_unavailable' });
  } finally {
    clearTimeout(timer);
  }
}

export function createAskMiddleware(options: AskProxyOptions): AskMiddleware {
  const allow = createLimiter(options.maxRequestsPerMinute ?? DEFAULT_REQUESTS_PER_MINUTE, options.now ?? Date.now);

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      sendJson(res, 403, { error: 'cross_site' });
      return;
    }
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      sendJson(res, 415, { error: 'json_only' });
      return;
    }
    const raw = await readBody(req);
    if (raw === null) {
      sendJson(res, 413, { error: 'too_large' });
      return;
    }
    let parsed: z.infer<typeof requestSchema>;
    try {
      parsed = requestSchema.parse(JSON.parse(raw));
    } catch {
      sendJson(res, 400, { error: 'invalid_request' });
      return;
    }
    const { apiKey, model } = options;
    if (!apiKey || !model) {
      sendJson(res, 503, { mode: 'replay', reason: 'no_key' });
      return;
    }
    if (!allow()) {
      sendJson(res, 429, { error: 'rate_limited' });
      return;
    }
    await streamProgram({ ...options, apiKey, model }, parsed, res);
  };

  return (req, res, next) => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method !== 'POST' || path !== ASK_PATH) {
      next();
      return;
    }
    handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
      else res.end();
    });
  };
}
