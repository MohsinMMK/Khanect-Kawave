import type { ReactNode } from "react"

import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"

/** A checkout question. Each step moves focus here. */
export function CheckoutQuestion({ children }: { children: ReactNode }) {
  return (
    <SectionTitle
      size="lg"
      data-slot="checkout-question"
      tabIndex={-1}
      className="outline-none"
    >
      {children}
    </SectionTitle>
  )
}

/** The muted card a step keeps its fields in. */
export function CheckoutPanel({ children }: { children: ReactNode }) {
  return (
    <RecordPanel variant="muted" padding="fields" className="flex flex-col">
      {children}
    </RecordPanel>
  )
}
