/**
 * Facts for the OpenUI panel, gathered in the browser from the canonical
 * read tools.
 *
 * Code computes every figure here: budget, prices, dates and the staging
 * proposals. The model receives these facts only to choose and order
 * components; it never computes a number, and the renderers look every figure
 * up by id from this same object.
 */

import { z } from 'zod';
import { DESTINATIONS } from '../../inventory.js';
import type { RuntimeTool } from '@webmcp-loom/runtime';
import type { CityId } from '../../types.js';

export const MAX_QUESTION_CHARS = 500;

export const TOPICS = ['flights', 'stays', 'activities', 'budget', 'itinerary'] as const;
export type Topic = (typeof TOPICS)[number];

const CITY_IDS = ['hakone', 'kyoto', 'nara', 'osaka', 'tokyo'] as const;
const cityId = z.enum(CITY_IDS);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ref = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const rupees = z.number().int();
const label = z.string().max(80);

const budgetSchema = z.object({
  budgetInr: rupees,
  committedInr: rupees,
  remainingInr: rupees,
  overBudget: z.boolean(),
  byKind: z.object({ activity: rupees, flight: rupees, stay: rupees }),
});

const constraintsSchema = z.object({
  budgetInr: rupees,
  startDate: isoDate,
  endDate: isoDate,
  totalDays: z.number().int(),
  originCode: z.string().length(3),
  mustKeepCities: z.array(cityId),
  avoidRedEyeFlights: z.boolean(),
  bookingEnabled: z.literal(false),
});

const itemSchema = z.object({
  id: ref,
  kind: z.enum(['activity', 'flight', 'stay']),
  date: isoDate,
  label,
  priceInr: rupees,
  cityId: cityId.optional(),
  nights: z.number().int().optional(),
});

const flightSchema = z.object({
  id: ref,
  carrier: label,
  originCode: z.string().length(3),
  destinationCode: z.string().length(3),
  departureDate: isoDate,
  departureTime: z.string().max(5),
  arrivalTime: z.string().max(5),
  priceInr: rupees,
  redEye: z.boolean(),
});

const staySchema = z.object({
  id: ref,
  cityId,
  name: label,
  pricePerNightInr: rupees,
  rating: z.number(),
  walkMinutesToStation: z.number().int(),
});

const activitySchema = z.object({
  id: ref,
  cityId,
  name: label,
  priceInr: rupees,
  durationMinutes: z.number().int(),
  tags: z.array(z.string().max(16)).max(5),
});

const proposalSchema = z.object({
  id: ref,
  kind: z.enum(['activity', 'flight', 'stay']),
  refId: ref,
  date: isoDate,
  nights: z.number().int().min(1).max(14).optional(),
  label,
  priceInr: rupees,
  fitsBudget: z.boolean(),
});

/** The exact shape the browser sends and the proxy accepts. Anything else is refused. */
export const askFactsSchema = z.object({
  revision: z.number().int().min(1),
  focus: z.object({ cities: z.array(cityId).max(5), topics: z.array(z.enum(TOPICS)).min(1).max(5) }),
  constraints: constraintsSchema,
  budget: budgetSchema,
  days: z.array(z.object({ date: isoDate, itemIds: z.array(ref).max(40) })).max(31),
  items: z.array(itemSchema).max(40),
  flights: z.array(flightSchema).max(12),
  stays: z.array(staySchema).max(12),
  activities: z.array(activitySchema).max(16),
  proposals: z.array(proposalSchema).max(6),
});

export type AskFacts = z.infer<typeof askFactsSchema>;
export type AskProposal = z.infer<typeof proposalSchema>;
export interface AskFocus { cities: CityId[]; topics: Topic[] }

const TOPIC_PATTERNS: Readonly<Record<Topic, RegExp>> = {
  flights: /\b(flights?|fly|flying|airfares?|planes?)\b/i,
  stays: /\b(stays?|hotels?|ryokan|hostels?|sleep|accommodation|nights?|plan|planning)\b/i,
  activities: /\b(activit(y|ies)|things to do|sights?|see|tours?|food|temples?|plan|planning)\b/i,
  budget: /\b(budget|afford|spend|spent|spending|cost|costs|money|remaining|left|over)\b/i,
  itinerary: /\b(itinerary|schedule|board|so far)\b/i,
};

/** Reads which cities and topics a question is about. Pure keyword matching; no model involved. */
export function detectFocus(question: string): AskFocus {
  const lower = question.toLowerCase();
  const cities = DESTINATIONS
    .map((destination) => ({ id: destination.id, at: lower.indexOf(destination.name.toLowerCase()) }))
    .filter((entry) => entry.at >= 0)
    .sort((left, right) => left.at - right.at)
    .map((entry) => entry.id);
  const topics = TOPICS.filter((topic) => TOPIC_PATTERNS[topic].test(question));
  if (topics.length === 0) return { cities, topics: ['budget', 'itinerary'] };
  if (topics.length === 1 && topics[0] === 'budget') return { cities, topics: ['budget', 'itinerary'] };
  return { cities, topics };
}

const AIRPORTS: Readonly<Record<CityId, readonly string[]>> = {
  tokyo: ['NRT', 'HND'],
  hakone: [],
  kyoto: ['KIX'],
  nara: ['KIX'],
  osaka: ['KIX'],
};

const MAX_ACTIVITIES = 8;

const constraintsResult = z.object({ revision: z.number().int(), constraints: constraintsSchema });
const itineraryResult = z.object({ revision: z.number().int(), items: z.array(itemSchema.loose()) });
const budgetResult = z.object({ revision: z.number().int(), budget: budgetSchema });
const flightsResult = z.object({ revision: z.number().int(), flights: z.array(flightSchema) });
const staysResult = z.object({ revision: z.number().int(), stays: z.array(staySchema) });
const activitiesResult = z.object({ revision: z.number().int(), activities: z.array(activitySchema) });

/**
 * Runs one read tool through its canonical executor. A tool that is not
 * annotated read-only is refused before it runs, so gathering facts can never
 * stage, move or remove anything.
 */
async function readTool<T extends { revision: number }>(
  tools: readonly RuntimeTool[],
  name: string,
  input: Record<string, string | number | boolean>,
  schema: z.ZodType<T>,
  revisions: number[],
): Promise<T> {
  const tool = tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`The ${name} tool is not available.`);
  if (tool.annotations.readOnlyHint !== true) {
    throw new Error(`The ${name} tool is not read-only, so the panel will not run it.`);
  }
  const result = schema.parse(await tool.execute(input, { signal: undefined, expectedStateRevision: undefined }));
  revisions.push(result.revision);
  return result;
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

type Item = z.infer<typeof itemSchema>;
type RawItem = Item & { flightId?: unknown };
type Flight = z.infer<typeof flightSchema>;
type Stay = z.infer<typeof staySchema>;
type Constraints = z.infer<typeof constraintsSchema>;
type Draft = Omit<AskProposal, 'fitsBudget'>;

/** The cheapest listed flight that is not staged yet and respects the red-eye rule. */
function flightProposal(flights: readonly Flight[], items: readonly RawItem[], constraints: Constraints): Draft[] {
  const staged = new Set(items.map((item) => item.flightId));
  const pick = flights.find((flight) => !staged.has(flight.id) && !(constraints.avoidRedEyeFlights && flight.redEye));
  if (pick === undefined) return [];
  return [{
    id: `chg-flight-${pick.id}`,
    kind: 'flight',
    refId: pick.id,
    date: pick.departureDate,
    label: `${pick.carrier} ${pick.originCode}–${pick.destinationCode}`,
    priceInr: pick.priceInr,
  }];
}

/** Chains one cheapest stay per city after the last staged checkout, inside the trip window. */
function stayProposals(cities: readonly CityId[], stays: readonly Stay[], items: readonly Item[], constraints: Constraints): Draft[] {
  const stayed = items.filter((item) => item.kind === 'stay');
  let cursor = stayed.reduce((latest, item) => {
    const checkout = addDays(item.date, item.nights ?? 1);
    return checkout > latest ? checkout : latest;
  }, constraints.startDate);
  const drafts: Draft[] = [];
  for (const city of cities) {
    if (stayed.some((item) => item.cityId === city)) continue;
    const cheapest = stays.find((stay) => stay.cityId === city);
    const suggested = DESTINATIONS.find((destination) => destination.id === city)?.suggestedNights ?? 1;
    const nights = Math.min(suggested, daysBetween(cursor, constraints.endDate));
    if (cheapest === undefined || nights < 1) continue;
    drafts.push({
      id: `chg-stay-${cheapest.id}`,
      kind: 'stay',
      refId: cheapest.id,
      date: cursor,
      nights,
      label: `${cheapest.name}, ${nights} nights`,
      priceInr: cheapest.pricePerNightInr * nights,
    });
    cursor = addDays(cursor, nights);
  }
  return drafts;
}

/** Marks each proposal by whether the plan still fits the cap once it and every earlier one are staged. */
function withBudget(drafts: readonly Draft[], remainingInr: number): AskProposal[] {
  let left = remainingInr;
  return drafts.map((draft) => {
    left -= draft.priceInr;
    return { ...draft, fitsBudget: left >= 0 };
  });
}

function checkQuestion(question: string): void {
  const length = Array.from(question.trim()).length;
  if (length === 0) throw new Error('Ask a question first.');
  if (length > MAX_QUESTION_CHARS) throw new Error(`Questions are limited to ${MAX_QUESTION_CHARS} characters.`);
}

async function searchFlights(tools: readonly RuntimeTool[], focus: AskFocus, revisions: number[]): Promise<Flight[]> {
  const airports = focus.cities.flatMap((city) => AIRPORTS[city]);
  const searches = airports.length === 0 ? [{}] : airports.map((code) => ({ destinationCode: code }));
  const found: Flight[] = [];
  for (const input of searches) {
    found.push(...(await readTool(tools, 'search_flights', input, flightsResult, revisions)).flights);
  }
  return [...new Map(found.map((flight) => [flight.id, flight])).values()]
    .sort((left, right) => left.priceInr - right.priceInr);
}

async function searchStays(tools: readonly RuntimeTool[], cities: readonly CityId[], revisions: number[]): Promise<Stay[]> {
  const found: Stay[] = [];
  for (const city of cities) {
    const stays = (await readTool(tools, 'search_stays', { cityId: city }, staysResult, revisions)).stays;
    found.push(...[...stays].sort((left, right) => left.pricePerNightInr - right.pricePerNightInr));
  }
  return found;
}

async function searchActivities(
  tools: readonly RuntimeTool[],
  cities: readonly CityId[],
  revisions: number[],
): Promise<AskFacts['activities']> {
  const perCity = Math.max(2, Math.floor(MAX_ACTIVITIES / Math.max(1, cities.length)));
  const found: AskFacts['activities'] = [];
  for (const city of cities) {
    const activities = (await readTool(tools, 'search_activities', { cityId: city }, activitiesResult, revisions)).activities;
    found.push(...[...activities].sort((left, right) => left.priceInr - right.priceInr).slice(0, perCity));
  }
  return found;
}

/** Gathers the facts for one question from the read tools only. */
export async function collectFacts(tools: readonly RuntimeTool[], question: string): Promise<AskFacts> {
  checkQuestion(question);
  const focus = detectFocus(question);
  const revisions: number[] = [];
  const { constraints } = await readTool(tools, 'get_trip_constraints', {}, constraintsResult, revisions);
  const { items: rawItems } = await readTool(tools, 'get_itinerary', {}, itineraryResult, revisions);
  const { budget } = await readTool(tools, 'get_budget_summary', {}, budgetResult, revisions);
  const cities = focus.cities.length > 0 ? focus.cities : [...constraints.mustKeepCities];

  const flights = focus.topics.includes('flights') ? await searchFlights(tools, focus, revisions) : [];
  const stays = focus.topics.includes('stays') ? await searchStays(tools, cities, revisions) : [];
  const activities = focus.topics.includes('activities') ? await searchActivities(tools, cities, revisions) : [];

  const revision = revisions[0] ?? 0;
  if (revisions.some((entry) => entry !== revision)) {
    throw new Error('The plan changed while the panel was reading it. Ask again.');
  }

  const items: Item[] = rawItems.map((item) => itemSchema.parse(item));
  const byDate = new Map<string, string[]>();
  for (const item of [...items].sort((left, right) => left.date.localeCompare(right.date))) {
    byDate.set(item.date, [...(byDate.get(item.date) ?? []), item.id]);
  }

  const drafts = [
    ...(focus.topics.includes('flights') ? flightProposal(flights, rawItems, constraints) : []),
    ...(focus.topics.includes('stays') ? stayProposals(cities, stays, items, constraints) : []),
  ];

  return askFactsSchema.parse({
    revision,
    focus,
    constraints,
    budget,
    days: [...byDate.entries()].map(([date, itemIds]) => ({ date, itemIds })),
    items,
    flights,
    stays,
    activities,
    proposals: withBudget(drafts, budget.remainingInr),
  });
}
