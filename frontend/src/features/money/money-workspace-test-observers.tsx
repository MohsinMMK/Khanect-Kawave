import { useEffect, type ComponentProps } from "react"

import type * as AppSelectModule from "@/components/app-select"
import type * as SettlementFieldsModule from "@/components/settlement-fields"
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

export function observeMoneyForm(actual: typeof MoneyFormModule) {
  // Transparent observer: delegates everything unchanged to the real sheet
  // so the suite exercises the actual Money task composition and fence.
  function ObservedMoneyForm(props: MoneyFormProps) {
    useEffect(() => {
      if (!observedMoneySubmit) observedMoneySubmit = props.onSubmit
    }, [props.onSubmit])
    return <actual.MoneyForm {...props} />
  }
  return { ...actual, MoneyForm: ObservedMoneyForm }
}

let observedSettlement: unknown = undefined
const observedSelects = new Map<string, unknown>()

export function resetObservedPaymentDraft() {
  observedSettlement = undefined
  observedSelects.clear()
}

/** The payment sheet's committed field values, read from public props. */
export function observedPaymentDraft() {
  const amount = document.querySelector<HTMLInputElement>('input[id$="-aamt"]')
  const documentId = [...observedSelects.entries()].find(([id]) =>
    id.endsWith("-adoc")
  )?.[1]
  return {
    settlement: observedSettlement,
    allocationDocumentId: documentId,
    allocationAmount: amount?.value,
  }
}

export function observeSettlementFields(actual: typeof SettlementFieldsModule) {
  function ObservedSettlementFields(
    props: ComponentProps<typeof actual.SettlementFields>
  ) {
    useEffect(() => {
      observedSettlement = props.value
    }, [props.value])
    return <actual.SettlementFields {...props} />
  }
  return { ...actual, SettlementFields: ObservedSettlementFields }
}

export function observeAppSelect(actual: typeof AppSelectModule) {
  function ObservedAppSelect(props: ComponentProps<typeof actual.AppSelect>) {
    useEffect(() => {
      if (props.id) observedSelects.set(props.id, props.value)
    }, [props.id, props.value])
    return <actual.AppSelect {...props} />
  }
  return { ...actual, AppSelect: ObservedAppSelect }
}
