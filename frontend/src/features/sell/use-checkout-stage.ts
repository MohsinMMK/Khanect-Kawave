import { useState } from "react"

import {
  checkoutStageBefore,
  earlierCheckoutStage,
  type CheckoutStage,
} from "./checkout-steps"

/** The checkout's current question, and the first one this sale was asked. */
export function useCheckoutStage() {
  const [{ stage, first }, setState] = useState<{
    stage: CheckoutStage
    first: CheckoutStage
  }>({ stage: "customer", first: "customer" })
  return {
    stage,
    /** Opens the checkout at its first question. */
    enter: (start: CheckoutStage) => setState({ stage: start, first: start }),
    goTo: (next: CheckoutStage) =>
      setState((current) => ({
        stage: next,
        first: earlierCheckoutStage(current.first, next),
      })),
    /** The question Back opens from `shown`, or null to leave for the cart. */
    before: (shown: CheckoutStage) => checkoutStageBefore(shown, first),
  }
}
