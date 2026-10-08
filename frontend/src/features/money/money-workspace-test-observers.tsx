import {
  Children,
  isValidElement,
  useEffect,
  type ComponentProps,
  type ReactNode,
} from "react"

import { SettlementFields } from "@/components/settlement-fields"
import type * as StepFlowModule from "@/components/step-flow"
import type * as MoneyFormModule from "./money-form"
import type { MoneyFormProps } from "./money-form"

// Transparent observers for the Money workspace suites. Kept apart from the
// shared helpers so a mock factory never imports the workspace it mocks into.

export let observedMoneySubmit: MoneyFormProps["onSubmit"] | null = null

export function resetObservedMoneySubmit() {
  observedMoneySubmit = null
}

export function getObservedMoneySubmit(): MoneyFormProps["onSubmit"] {
  const submit = observedMoneySubmit
  if (!submit) throw new Error("No committed Money submit callback observed.")
  return submit
}

export let observedPaymentDraft: {
  settlement: unknown
  allocationDocumentId: unknown
  allocationAmount: unknown
} | null = null

export function observeStepFlow(actual: typeof StepFlowModule) {
  function ObservedStepFlow(props: ComponentProps<typeof actual.StepFlow>) {
    useEffect(() => {
      if (props.steps[0]?.title !== "Choose customer") return
      // Inactive panels are intentionally unmounted. Observe the public child
      // element props, before any party setter can clear allocation, without
      // mounting hidden panels or bypassing the real flow's navigation guards.
      const draft = {
        settlement: undefined as unknown,
        allocationDocumentId: undefined as unknown,
        allocationAmount: undefined as unknown,
      }
      function inspect(children: ReactNode) {
        Children.forEach(children, (child) => {
          if (
            !isValidElement<{
              children?: ReactNode
              id?: string
              value?: unknown
            }>(child)
          )
            return
          if (child.type === SettlementFields)
            draft.settlement = child.props.value
          if (child.props.id?.endsWith("-adoc"))
            draft.allocationDocumentId = child.props.value
          if (child.props.id?.endsWith("-aamt"))
            draft.allocationAmount = child.props.value
          inspect(child.props.children)
        })
      }
      inspect(props.children)
      observedPaymentDraft = draft
    }, [props.children, props.steps])
    return <actual.StepFlow {...props} />
  }
  return { ...actual, StepFlow: ObservedStepFlow }
}

export function observeMoneyForm(actual: typeof MoneyFormModule) {
  // Transparent observer: delegates everything unchanged to the real host
  // so the suite exercises the actual Money task composition and fence.
  function ObservedMoneyFormTaskHost(
    props: MoneyFormProps & { children: ReactNode }
  ) {
    useEffect(() => {
      if (!observedMoneySubmit) observedMoneySubmit = props.onSubmit
    }, [props.onSubmit])
    return <actual.MoneyFormTaskHost {...props} />
  }
  return { ...actual, MoneyFormTaskHost: ObservedMoneyFormTaskHost }
}
