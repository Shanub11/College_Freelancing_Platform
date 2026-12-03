import { track } from "./analytics";

/**
 * Product analytics events.
 *
 * Every event is defined here so its name and properties are checked by the
 * type system and covered by `tests/analyticsEvents.test.ts`. Properties are
 * limited to identifiers and enum-like strings on purpose: the app handles PAN,
 * bank details, passwords and chat bodies, so no email, name, title, amount or
 * free text may ever be attached to an analytics event.
 */
export type AnalyticsEventName =
  | "signed_up"
  | "gig_posted"
  | "proposal_sent"
  | "order_created"
  | "funds_released";

export type OrderCreatedSource = "proposal" | "direct_hire";
export type FundsReleasedSource = "release_modal" | "order_card";

export interface AnalyticsEvent {
  name: AnalyticsEventName;
  properties?: Record<string, string>;
}

const event = <N extends AnalyticsEventName>(
  name: N,
  properties?: Record<string, string>
): AnalyticsEvent => ({ name, properties });

export const analyticsEvents = {
  /** A password account was created (Google sign-up is not observable client-side). */
  signedUp: () => event("signed_up", { method: "password" }),

  /** A freelancer published a gig. The category is a fixed taxonomy value. */
  gigPosted: (category: string) => event("gig_posted", { category }),

  /** A freelancer submitted a proposal. The id is an opaque Convex document id. */
  proposalSent: (projectId: string) => event("proposal_sent", { projectId }),

  /** An order came into existence, either from an accepted proposal or a direct hire. */
  orderCreated: (source: OrderCreatedSource) => event("order_created", { source }),

  /** The client approved delivery, releasing the escrowed funds. */
  fundsReleased: (source: FundsReleasedSource) =>
    event("funds_released", { source }),
};

/**
 * Emits `event` only after `mutation` resolves, and returns its result so it can
 * sit inline where the mutation call was. A rejected mutation emits nothing.
 *
 * Keeping the ordering here (rather than in each component) is what the harness
 * exercises: awaiting the mutation first is the whole guarantee.
 */
export async function trackWhenSucceeded<T>(
  mutation: Promise<T>,
  analyticsEvent: AnalyticsEvent
): Promise<T> {
  const result = await mutation;
  track(analyticsEvent.name, analyticsEvent.properties);
  return result;
}
