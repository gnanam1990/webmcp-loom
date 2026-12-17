/**
 * "Ask the planner": an OpenUI panel next to the board.
 *
 * The browser runs the read tools, the model (through the key proxy) picks and
 * orders components, and the page validates the program before it renders.
 * The panel's only write path is `session.proposeChange`, which goes through
 * the runtime's visible approval dialog and revision check. It never books.
 */

import { Renderer } from '@openuidev/react-lang';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { chooseView, requestProgram } from './openui/ask-client.js';
import { collectFacts, MAX_QUESTION_CHARS } from './openui/facts.js';
import { AskHostContext, tripLibrary } from './openui/library.js';
import type { RuntimeTool } from '@webmcp-loom/runtime';
import type { AskView, ReplayReason } from './openui/ask-client.js';
import type { AskFacts } from './openui/facts.js';
import type { Session } from './session.js';

export const DEMO_QUESTIONS = [
  'Plan Kyoto and Osaka under my budget',
  'Am I over budget?',
  'Cheapest flight to Tokyo',
] as const;

const REPLAY_REASON_TEXT: Readonly<Record<ReplayReason, string>> = {
  no_key: 'no model key on this server',
  proxy_unavailable: 'no ask proxy on this host',
  provider_unavailable: 'the model did not answer',
  rate_limited: 'too many questions; try again in a minute',
  invalid_output: 'the model\'s layout failed the checks',
};

type AskState =
  | { phase: 'idle' }
  | { phase: 'error'; message: string }
  | { phase: 'streaming'; facts: AskFacts; text: string }
  | { phase: 'ready'; facts: AskFacts; view: AskView };

export interface OpenUiViewProps {
  view: AskView | null;
  facts: AskFacts;
  /** Text received so far while the model streams; rendered read-only. */
  streamingText: string | null;
  canReview: boolean;
  reviewBlockedReason: string | null;
  onReview: (changeId: string) => void;
}

/** The fixed shell around a generated program: honest mode label, renderer, source. */
export function OpenUiView({ view, facts, streamingText, canReview, reviewBlockedReason, onReview }: OpenUiViewProps): React.JSX.Element {
  const streaming = view === null;
  const badge = streaming
    ? 'Streaming from the model…'
    : view.mode === 'live'
      ? 'Generated live · synthetic trip data'
      : 'Replay layout · synthetic trip data';
  return (
    <div className="oui-shell">
      <p className="oui-mode">
        <span className={`chip ${!streaming && view.mode === 'live' ? 'chip--ok' : 'chip--quiet'}`}>{badge}</span>
        {!streaming && view.mode === 'replay' && (
          <span className="oui-muted"> Code-built layout because {REPLAY_REASON_TEXT[view.reason]}.</span>
        )}
        <span className="oui-muted"> Revision {facts.revision}</span>
      </p>
      <AskHostContext.Provider value={{ facts, canReview: canReview && !streaming, reviewBlockedReason }}>
        <Renderer
          response={view?.program ?? streamingText}
          library={tripLibrary}
          isStreaming={streaming}
          onAction={(event) => {
            if (streaming || event.type !== 'ReviewChange') return;
            const changeId = event.params.changeId;
            if (typeof changeId === 'string') onReview(changeId);
          }}
        />
      </AskHostContext.Provider>
      {view !== null && (
        <details className="oui-source">
          <summary>View OpenUI Lang</summary>
          <pre><code>{view.program}</code></pre>
        </details>
      )}
    </div>
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'The planner could not read the trip.';
}

export function OpenUiPanel({ session, tools }: { session: Session; tools: readonly RuntimeTool[] }): React.JSX.Element {
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [question, setQuestion] = useState<string>(DEMO_QUESTIONS[0]);
  const [state, setState] = useState<AskState>({ phase: 'idle' });
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  const busy = snapshot.status === 'running' || snapshot.status === 'awaiting_approval';
  const asking = state.phase === 'streaming';

  const ask = async (text: string): Promise<void> => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    let facts: AskFacts;
    try {
      facts = await collectFacts(tools, text);
    } catch (error) {
      setState({ phase: 'error', message: errorText(error) });
      return;
    }
    setState({ phase: 'streaming', facts, text: '' });
    try {
      const outcome = await requestProgram(text, facts, {
        signal: controller.signal,
        onText: (received) => setState((current) => (
          current.phase === 'streaming' && current.facts === facts ? { ...current, text: received } : current
        )),
      });
      if (!controller.signal.aborted) setState({ phase: 'ready', facts, view: chooseView(outcome, facts) });
    } catch {
      // A stream cut mid-way still leaves the person a working, honest panel.
      if (!controller.signal.aborted) {
        setState({ phase: 'ready', facts, view: chooseView({ mode: 'replay', reason: 'provider_unavailable' }, facts) });
      }
    }
  };

  const submit = (text: string): void => {
    const trimmed = text.trim();
    if (trimmed === '' || asking) return;
    setQuestion(trimmed);
    void ask(trimmed);
  };

  const facts = state.phase === 'streaming' || state.phase === 'ready' ? state.facts : null;
  const moved = facts !== null && facts.revision !== snapshot.trip.revision;
  const reviewBlockedReason = busy
    ? 'Finish or stop the agent run before reviewing this change.'
    : moved
      ? 'The board changed after this answer. Ask again for a fresh suggestion.'
      : null;

  const review = (changeId: string): void => {
    if (facts === null || reviewBlockedReason !== null) return;
    const proposal = facts.proposals.find((entry) => entry.id === changeId);
    if (proposal === undefined) return;
    const summary = `${proposal.label} is staged on the board. Nothing is booked.`;
    const base = { plannedRevision: facts.revision, refId: proposal.refId, date: proposal.date, summary };
    void session.proposeChange(
      proposal.kind === 'stay'
        ? { ...base, kind: 'stay', nights: proposal.nights ?? 1 }
        : { ...base, kind: proposal.kind },
    );
  };

  return (
    <section className="panel ask-panel" aria-labelledby="ask-heading">
      <h2 id="ask-heading">Ask the planner</h2>
      <p className="oui-muted ask-panel__lede">
        Code reads your trip and works out every figure. The model only picks which views to show.
      </p>
      <form
        className="ask-panel__form"
        onSubmit={(event) => {
          event.preventDefault();
          submit(question);
        }}
      >
        <label className="sr-only" htmlFor="ask-question">Question about your trip</label>
        <input
          id="ask-question"
          className="ask-panel__input"
          value={question}
          maxLength={MAX_QUESTION_CHARS}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button type="submit" className="button button--primary" disabled={asking || question.trim() === ''}>
          {asking ? 'Asking…' : 'Ask'}
        </button>
      </form>
      <div className="ask-panel__chips" role="group" aria-label="Example questions">
        {DEMO_QUESTIONS.map((demo) => (
          <button key={demo} type="button" className="chip-button" disabled={asking} onClick={() => submit(demo)}>
            {demo}
          </button>
        ))}
      </div>
      <div aria-live="polite" aria-busy={asking}>
        {state.phase === 'error' && <p className="note note--warn" role="status">{state.message}</p>}
        {facts !== null && (
          <OpenUiView
            view={state.phase === 'ready' ? state.view : null}
            facts={facts}
            streamingText={state.phase === 'streaming' ? state.text : null}
            canReview={reviewBlockedReason === null}
            reviewBlockedReason={reviewBlockedReason}
            onReview={review}
          />
        )}
      </div>
    </section>
  );
}
