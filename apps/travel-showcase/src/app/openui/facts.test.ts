import { describe, expect, it } from 'vitest';
import { createTripStore } from '../../state.js';
import { createTravelTools } from '../../tools.js';
import { askFactsSchema, collectFacts, detectFocus } from './facts.js';
import type { RuntimeTool } from '@webmcp-loom/runtime';

function freshTools(): { store: ReturnType<typeof createTripStore>; tools: RuntimeTool[] } {
  const store = createTripStore();
  return { store, tools: createTravelTools(store) };
}

describe('ask focus', () => {
  it('reads the cities and topics a question asks about', () => {
    expect(detectFocus('Plan Kyoto and Osaka under my budget')).toEqual({
      cities: ['kyoto', 'osaka'],
      topics: ['stays', 'activities', 'budget'],
    });
    expect(detectFocus('Cheapest flight to Tokyo')).toEqual({ cities: ['tokyo'], topics: ['flights'] });
    expect(detectFocus('Am I over budget?')).toEqual({ cities: [], topics: ['budget', 'itinerary'] });
  });

  it('falls back to the budget and the board when nothing matches', () => {
    expect(detectFocus('hello there')).toEqual({ cities: [], topics: ['budget', 'itinerary'] });
  });
});

describe('collectFacts', () => {
  it('reports the same budget figures the store and the budget panel use', async () => {
    const { store, tools } = freshTools();
    store.addItem(1, { kind: 'flight', flightId: 'fl-blr-nrt-day', date: '2026-11-05' });

    const facts = await collectFacts(tools, 'Am I over budget?');

    expect(facts.revision).toBe(store.getState().revision);
    expect(facts.budget).toEqual(store.getBudgetSummary());
    expect(facts.items.map((item) => item.id)).toEqual(store.getState().items.map((item) => item.id));
    expect(facts.days).toEqual([{ date: '2026-11-05', itemIds: [store.getState().items[0]?.id] }]);
    expect(facts.constraints.bookingEnabled).toBe(false);
    expect(askFactsSchema.parse(facts)).toEqual(facts);
  });

  it('puts the cheapest non-red-eye Tokyo flight forward, not the cheaper red-eye', async () => {
    const { tools } = freshTools();
    const facts = await collectFacts(tools, 'Cheapest flight to Tokyo');

    expect(facts.flights.map((flight) => flight.id)).toEqual([
      'fl-blr-nrt-redeye',
      'fl-blr-nrt-day',
      'fl-blr-hnd-morning',
    ]);
    expect(facts.proposals).toEqual([{
      id: 'chg-flight-fl-blr-nrt-day',
      kind: 'flight',
      refId: 'fl-blr-nrt-day',
      date: '2026-11-05',
      label: 'Sakura Airways BLR–NRT',
      priceInr: 38_500,
      fitsBudget: true,
    }]);
  });

  it('chains the cheapest stays for each asked city without leaving the trip window', async () => {
    const { tools } = freshTools();
    const facts = await collectFacts(tools, 'Plan Kyoto and Osaka under my budget');

    expect(facts.stays.every((stay) => stay.cityId === 'kyoto' || stay.cityId === 'osaka')).toBe(true);
    expect(facts.activities.every((entry) => entry.cityId === 'kyoto' || entry.cityId === 'osaka')).toBe(true);
    expect(facts.proposals).toEqual([
      {
        id: 'chg-stay-st-kyo-budget',
        kind: 'stay',
        refId: 'st-kyo-budget',
        date: '2026-11-05',
        nights: 3,
        label: 'Gion Guesthouse, 3 nights',
        priceInr: 8_700,
        fitsBudget: true,
      },
      {
        id: 'chg-stay-st-osa-budget',
        kind: 'stay',
        refId: 'st-osa-budget',
        date: '2026-11-08',
        nights: 2,
        label: 'Namba Pod Stay, 2 nights',
        priceInr: 5_200,
        fitsBudget: true,
      },
    ]);
  });

  it('does not propose a stay for a city that already has one staged', async () => {
    const { store, tools } = freshTools();
    store.addItem(1, { kind: 'stay', stayId: 'st-kyo-mid', date: '2026-11-05', nights: 4 });

    const facts = await collectFacts(tools, 'Plan Kyoto and Osaka');

    expect(facts.proposals.map((proposal) => proposal.refId)).toEqual(['st-osa-budget']);
    expect(facts.proposals[0]?.date).toBe('2026-11-09');
  });

  it('marks a proposal that would break the budget', async () => {
    const store = createTripStore({
      budgetInr: 35_000,
      startDate: '2026-11-05',
      endDate: '2026-11-14',
      totalDays: 10,
      originCode: 'BLR',
      mustKeepCities: ['tokyo', 'kyoto'],
      avoidRedEyeFlights: true,
      bookingEnabled: false,
    });
    const facts = await collectFacts(createTravelTools(store), 'Cheapest flight to Tokyo');

    expect(facts.proposals.map((proposal) => [proposal.refId, proposal.fitsBudget])).toEqual([
      ['fl-blr-nrt-day', false],
    ]);
  });

  it('refuses to run a tool that is not marked read-only', async () => {
    const { tools } = freshTools();
    const tampered = tools.map((tool) => (
      tool.name === 'get_itinerary' ? { ...tool, annotations: { readOnlyHint: false } } : tool
    ));
    await expect(collectFacts(tampered, 'Am I over budget?')).rejects.toThrow(/read-only/);
  });

  it('rejects a question longer than the ask limit', async () => {
    const { tools } = freshTools();
    await expect(collectFacts(tools, 'x'.repeat(501))).rejects.toThrow(/500/);
  });
});
