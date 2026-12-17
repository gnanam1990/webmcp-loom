import './private-renderer.js';
import { createLibrary, defineComponent, useTriggerAction } from '@openuidev/react-lang';
import { createContext, useContext } from 'react';
import { money } from '../../format.js';
import { DESTINATIONS } from '../../inventory.js';
import {
  activityPicksProps,
  budgetMeterProps,
  DESCRIPTIONS,
  flightOptionsProps,
  itineraryDayProps,
  noteProps,
  planProps,
  proposedChangeProps,
  stayOptionsProps,
  TRIP_ACTIONS,
} from './spec.js';
import type { AskFacts } from './facts.js';

/**
 * What the renderers read. Generated programs carry only ids; every figure on
 * screen comes from these code-computed facts.
 */
export interface AskHost {
  facts: AskFacts | null;
  /** False while streaming, while the agent works, or after the board moved on. */
  canReview: boolean;
  reviewBlockedReason: string | null;
}

export const AskHostContext = createContext<AskHost>({ facts: null, canReview: false, reviewBlockedReason: null });

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Tokyo' });
const formatDay = (iso: string): string => DAY.format(new Date(`${iso}T00:00:00Z`));
const cityName = (id: string): string => DESTINATIONS.find((entry) => entry.id === id)?.name ?? id;

function byId<T extends { id: string }>(rows: readonly T[], ids: readonly string[]): T[] {
  const index = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => index.get(id)).filter((row): row is T => row !== undefined);
}

function hours(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${(minutes / 60).toFixed(1)} h`;
}

const Plan = defineComponent({
  name: 'Plan',
  description: DESCRIPTIONS.Plan,
  props: planProps,
  component: function PlanView({ props, renderNode }) {
    return (
      <section className="oui-plan" aria-label={props.title}>
        <h3 className="oui-plan__title">{props.title}</h3>
        <div className="oui-plan__blocks">{renderNode(props.blocks)}</div>
      </section>
    );
  },
});

type ReviewPlan = Parameters<ReturnType<typeof useTriggerAction>>[2];

const TONE_MARK ={ info: 'i', warn: '!', ok: '✓' } as const;

const Note = defineComponent({
  name: 'Note',
  description: DESCRIPTIONS.Note,
  props: noteProps,
  component: function NoteView({ props }) {
    const tone = props.tone ?? 'info';
    return (
      <p className={`oui-note oui-note--${tone}`}>
        <span className="oui-note__mark" aria-hidden="true">{TONE_MARK[tone]}</span>
        <span>{props.text}</span>
      </p>
    );
  },
});

const BudgetMeter = defineComponent({
  name: 'BudgetMeter',
  description: DESCRIPTIONS.BudgetMeter,
  props: budgetMeterProps,
  component: function BudgetMeterView({ props }) {
    const budget = useContext(AskHostContext).facts?.budget;
    if (budget === undefined) return null;
    const used = Math.min(100, Math.round((budget.committedInr / budget.budgetInr) * 100));
    const left = budget.overBudget
      ? `${money(Math.abs(budget.remainingInr))} over budget`
      : `${money(budget.remainingInr)} remaining`;
    return (
      <div className="oui-budget">
        <p className="oui-budget__figure">
          <strong className={budget.overBudget ? 'is-over' : ''}>{money(budget.committedInr)}</strong>
          <span className="oui-muted"> of {money(budget.budgetInr)}</span>
        </p>
        <div className="meter" role="img" aria-label={budget.overBudget ? left : `${used}% of budget committed`}>
          <div className={`meter__fill ${budget.overBudget ? 'is-over' : ''}`} style={{ transform: `scaleX(${used / 100})` }} />
        </div>
        <p className={`oui-budget__left ${budget.overBudget ? 'is-over' : ''}`}>{left}</p>
        {props.showBreakdown === true && (
          <dl className="oui-budget__split">
            {(['flight', 'stay', 'activity'] as const).map((kind) => (
              <div key={kind}><dt>{kind}</dt><dd>{money(budget.byKind[kind])}</dd></div>
            ))}
          </dl>
        )}
      </div>
    );
  },
});

const ItineraryDay = defineComponent({
  name: 'ItineraryDay',
  description: DESCRIPTIONS.ItineraryDay,
  props: itineraryDayProps,
  component: function ItineraryDayView({ props }) {
    const facts = useContext(AskHostContext).facts;
    if (facts === null) return null;
    const days = facts.days.filter((day) => props.dates.includes(day.date));
    return (
      <ol className="oui-days">
        {days.map((day) => (
          <li key={day.date}>
            <strong className="oui-days__date">{formatDay(day.date)}</strong>
            <ul>
              {byId(facts.items, day.itemIds).map((item) => (
                <li key={item.id} className="oui-row">
                  <span>{item.label}</span>
                  <span className="oui-price">{money(item.priceInr)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    );
  },
});

const FlightOptions = defineComponent({
  name: 'FlightOptions',
  description: DESCRIPTIONS.FlightOptions,
  props: flightOptionsProps,
  component: function FlightOptionsView({ props }) {
    const facts = useContext(AskHostContext).facts;
    if (facts === null) return null;
    return (
      <ul className="oui-list" aria-label="Flight options">
        {byId(facts.flights, props.flightIds).map((flight) => (
          <li key={flight.id} className={`oui-row ${flight.id === props.highlight ? 'is-pick' : ''}`}>
            <span className="oui-row__main">
              <strong>{flight.carrier}</strong>
              <span className="oui-muted">
                {flight.originCode}–{flight.destinationCode} · {formatDay(flight.departureDate)} · {flight.departureTime}
              </span>
            </span>
            {flight.redEye && <span className="chip chip--warn">Red-eye</span>}
            {flight.id === props.highlight && <span className="chip chip--ok">Suggested</span>}
            <span className="oui-price">{money(flight.priceInr)}</span>
          </li>
        ))}
      </ul>
    );
  },
});

const StayOptions = defineComponent({
  name: 'StayOptions',
  description: DESCRIPTIONS.StayOptions,
  props: stayOptionsProps,
  component: function StayOptionsView({ props }) {
    const facts = useContext(AskHostContext).facts;
    if (facts === null) return null;
    return (
      <ul className="oui-list" aria-label="Places to stay">
        {byId(facts.stays, props.stayIds).map((stay) => (
          <li key={stay.id} className={`oui-row ${stay.id === props.highlight ? 'is-pick' : ''}`}>
            <span className="oui-row__main">
              <strong>{stay.name}</strong>
              <span className="oui-muted">
                {cityName(stay.cityId)} · ★ {stay.rating.toFixed(1)} · {stay.walkMinutesToStation} min to the station
              </span>
            </span>
            {stay.id === props.highlight && <span className="chip chip--ok">Suggested</span>}
            <span className="oui-price">{money(stay.pricePerNightInr)} a night</span>
          </li>
        ))}
      </ul>
    );
  },
});

const ActivityPicks = defineComponent({
  name: 'ActivityPicks',
  description: DESCRIPTIONS.ActivityPicks,
  props: activityPicksProps,
  component: function ActivityPicksView({ props }) {
    const facts = useContext(AskHostContext).facts;
    if (facts === null) return null;
    return (
      <ul className="oui-list" aria-label="Activities">
        {byId(facts.activities, props.activityIds).map((activity) => (
          <li key={activity.id} className="oui-row">
            <span className="oui-row__main">
              <strong>{activity.name}</strong>
              <span className="oui-muted">{cityName(activity.cityId)} · {hours(activity.durationMinutes)}</span>
            </span>
            <span className="oui-price">{activity.priceInr === 0 ? 'Free' : money(activity.priceInr)}</span>
          </li>
        ))}
      </ul>
    );
  },
});

const ProposedChange = defineComponent({
  name: 'ProposedChange',
  description: DESCRIPTIONS.ProposedChange,
  props: proposedChangeProps,
  component: function ProposedChangeView({ props }) {
    const host = useContext(AskHostContext);
    const trigger = useTriggerAction();
    const proposal = host.facts?.proposals.find((entry) => entry.id === props.changeId);
    if (proposal === undefined) return null;
    const when = proposal.nights === undefined
      ? formatDay(proposal.date)
      : `${formatDay(proposal.date)}, ${proposal.nights} nights`;
    return (
      <div className="oui-change">
        <p className="oui-change__head">
          <span className="oui-change__kind">Suggested {proposal.kind}</span>
          <span className={`chip ${proposal.fitsBudget ? 'chip--ok' : 'chip--warn'}`}>
            {proposal.fitsBudget ? 'Fits the budget' : 'Goes over budget'}
          </span>
        </p>
        <p className="oui-row">
          <span className="oui-row__main"><strong>{proposal.label}</strong><span className="oui-muted">{when}</span></span>
          <span className="oui-price">{money(proposal.priceInr)}</span>
        </p>
        {props.onReview !== undefined && props.onReview !== null && (
          <button
            type="button"
            className="button button--primary"
            disabled={!host.canReview}
            // The validator already proved this is the one `@ReviewChange` for this changeId.
            // The cast only bridges the schema's optional `params` to the hook's exact type.
            onClick={() => trigger('Review this change', undefined, props.onReview as ReviewPlan)}
          >
            Review in the approval dialog
          </button>
        )}
        {!host.canReview && host.reviewBlockedReason !== null && (
          <p className="oui-muted oui-change__blocked">{host.reviewBlockedReason}</p>
        )}
        <p className="oui-muted oui-change__foot">
          Nothing is booked. The approval dialog shows the change before it lands on the board.
        </p>
      </div>
    );
  },
});

export const tripLibrary = createLibrary({
  root: 'Plan',
  components: [Plan, Note, BudgetMeter, ItineraryDay, FlightOptions, StayOptions, ActivityPicks, ProposedChange],
  actions: TRIP_ACTIONS,
});
