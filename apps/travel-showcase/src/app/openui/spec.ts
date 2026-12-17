/**
 * The trip planner's OpenUI vocabulary, without renderers.
 *
 * The ask proxy (prompt), the validator (parser schema) and the browser
 * renderers all read this one file, so the model, the checks and the page
 * agree on the same components. Props carry references only: every price,
 * date and name is looked up by the renderer from facts that code computed.
 */

import { action, createLibrary, defineAction, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod';

/** The only step generated UI may trigger. It opens the board's approval dialog; it never writes. */
export const reviewChangeAction = defineAction({
  name: 'ReviewChange',
  description: 'Open the board\'s existing approval dialog for one proposed change. It stages nothing by itself and never books.',
  params: z.object({ changeId: z.string().describe('A proposal id from the facts') }),
});

export const NOTE_TONES = ['info', 'warn', 'ok'] as const;

export const noteProps = z.object({
  text: z.string().describe('One plain sentence of guidance, at most 160 characters, with no digits, prices or dates'),
  tone: z.enum(NOTE_TONES).optional().describe('info, warn or ok'),
});

export const budgetMeterProps = z.object({
  showBreakdown: z.boolean().optional().describe('Also show the flight, stay and activity split'),
});

export const itineraryDayProps = z.object({
  dates: z.array(z.string()).describe('Day references from facts.days, earliest first'),
});

export const flightOptionsProps = z.object({
  flightIds: z.array(z.string()).describe('Flight ids from facts.flights, in the order to show them'),
  highlight: z.string().optional().describe('One of the listed flight ids to mark as the pick'),
});

export const stayOptionsProps = z.object({
  stayIds: z.array(z.string()).describe('Stay ids from facts.stays, in the order to show them'),
  highlight: z.string().optional().describe('One of the listed stay ids to mark as the pick'),
});

export const activityPicksProps = z.object({
  activityIds: z.array(z.string()).describe('Activity ids from facts.activities, in the order to show them'),
});

export const proposedChangeProps = z.object({
  changeId: z.string().describe('A proposal id from facts.proposals'),
  onReview: action().optional().describe('@ReviewChange with the same proposal id'),
});

export const DESCRIPTIONS = {
  Plan: 'The single root. Holds one to five blocks in reading order, most important first.',
  Note: 'A short sentence telling the traveller what matters now. Never repeats figures.',
  BudgetMeter: 'The trip budget: committed spend against the cap, and what is left or over.',
  ItineraryDay: 'The staged items on the listed days, with their prices.',
  FlightOptions: 'Flights to compare. The host shows carrier, times, price and whether it is a red-eye.',
  StayOptions: 'Places to stay to compare. The host shows nightly price, rating and walk to the station.',
  ActivityPicks: 'Activities worth adding. The host shows price and duration.',
  ProposedChange: 'One change code proposed for the board, with a button that opens the existing approval dialog.',
} as const;

const NoteSpec = defineComponent({ name: 'Note', description: DESCRIPTIONS.Note, props: noteProps, component: null });
const BudgetMeterSpec = defineComponent({ name: 'BudgetMeter', description: DESCRIPTIONS.BudgetMeter, props: budgetMeterProps, component: null });
const ItineraryDaySpec = defineComponent({ name: 'ItineraryDay', description: DESCRIPTIONS.ItineraryDay, props: itineraryDayProps, component: null });
const FlightOptionsSpec = defineComponent({ name: 'FlightOptions', description: DESCRIPTIONS.FlightOptions, props: flightOptionsProps, component: null });
const StayOptionsSpec = defineComponent({ name: 'StayOptions', description: DESCRIPTIONS.StayOptions, props: stayOptionsProps, component: null });
const ActivityPicksSpec = defineComponent({ name: 'ActivityPicks', description: DESCRIPTIONS.ActivityPicks, props: activityPicksProps, component: null });
const ProposedChangeSpec = defineComponent({ name: 'ProposedChange', description: DESCRIPTIONS.ProposedChange, props: proposedChangeProps, component: null });

export const planProps = z.object({
  title: z.string().describe('Short heading for this answer, with no digits'),
  blocks: z
    .array(z.union([
      NoteSpec.ref,
      BudgetMeterSpec.ref,
      ItineraryDaySpec.ref,
      FlightOptionsSpec.ref,
      StayOptionsSpec.ref,
      ActivityPicksSpec.ref,
      ProposedChangeSpec.ref,
    ]))
    .describe('One to five blocks in reading order'),
});

const PlanSpec = defineComponent({ name: 'Plan', description: DESCRIPTIONS.Plan, props: planProps, component: null });

export const COMPONENT_NAMES = [
  'Plan',
  'Note',
  'BudgetMeter',
  'ItineraryDay',
  'FlightOptions',
  'StayOptions',
  'ActivityPicks',
  'ProposedChange',
] as const;
export type ComponentName = (typeof COMPONENT_NAMES)[number];

export const ACTION_NAMES = ['ReviewChange'] as const;
export const TRIP_ACTIONS = [reviewChangeAction];

/** Renderer-free library: prompt text and the JSON schema the parser checks against. */
export const tripSpec = createLibrary({
  root: 'Plan',
  components: [
    PlanSpec,
    NoteSpec,
    BudgetMeterSpec,
    ItineraryDaySpec,
    FlightOptionsSpec,
    StayOptionsSpec,
    ActivityPicksSpec,
    ProposedChangeSpec,
  ],
  actions: TRIP_ACTIONS,
});
