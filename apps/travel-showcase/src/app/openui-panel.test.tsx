import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTripStore } from '../state.js';
import { createTravelTools } from '../tools.js';
import { collectFacts } from './openui/facts.js';
import { fallbackProgram } from './openui/program.js';
import { OpenUiView } from './openui-panel.js';
import type { AskFacts } from './openui/facts.js';

async function factsFor(question: string, stageFlight = false): Promise<AskFacts> {
  const store = createTripStore();
  if (stageFlight) store.addItem(1, { kind: 'flight', flightId: 'fl-blr-nrt-day', date: '2026-11-05' });
  return collectFacts(createTravelTools(store), question);
}

function render(facts: AskFacts, options: { canReview?: boolean; reviewBlockedReason?: string } = {}): string {
  return renderToStaticMarkup(
    <OpenUiView
      view={{ mode: 'replay', reason: 'no_key', program: fallbackProgram(facts) }}
      facts={facts}
      streamingText={null}
      canReview={options.canReview ?? true}
      reviewBlockedReason={options.reviewBlockedReason ?? null}
      onReview={() => undefined}
    />,
  );
}

describe('OpenUI panel rendering', () => {
  it('shows flight figures from the facts and labels the replay layout honestly', async () => {
    const html = render(await factsFor('Cheapest flight to Tokyo'));
    expect(html).toContain('Replay layout');
    expect(html).toContain('no model key');
    expect(html).toContain('Sakura Airways');
    expect(html).toContain('₹38,500');
    expect(html).toContain('Red-eye');
    expect(html).toContain('Review in the approval dialog');
    expect(html).toContain('Nothing is booked');
  });

  it('shows the same committed and remaining budget the store computes', async () => {
    const html = render(await factsFor('Am I over budget?', true));
    expect(html).toContain('₹38,500');
    expect(html).toContain('₹1,11,500 remaining');
    // Item labels come straight from the store (ASCII hyphen there).
    expect(html).toContain('Sakura Airways BLR-NRT');
  });

  it('disables the review button and says why when the board moved', async () => {
    const html = render(await factsFor('Cheapest flight to Tokyo'), {
      canReview: false,
      reviewBlockedReason: 'The board changed after this answer. Ask again.',
    });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Review in the approval dialog/);
    expect(html).toContain('The board changed after this answer. Ask again.');
  });

  it('shows stay and activity figures for a city plan', async () => {
    const html = render(await factsFor('Plan Kyoto and Osaka under my budget'));
    expect(html).toContain('Gion Guesthouse');
    expect(html).toContain('₹2,900 a night');
    expect(html).toContain('Fushimi Inari torii climb');
    expect(html).toContain('Gion Guesthouse, 3 nights');
  });
});
