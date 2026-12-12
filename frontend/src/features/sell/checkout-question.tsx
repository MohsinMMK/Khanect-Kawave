import type { ReactNode } from "react"

import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"

/**
 * A checkout question. Each step moves focus here. `description` is the one
 * muted line under it (a reason, a rule), kept with the question.
 */
export function CheckoutQuestion({
  children,
  description,
}: {
  children: ReactNode
  description?: ReactNode
}) {
  const question = (
    <SectionTitle
      size="lg"
      data-slot="checkout-question"
      tabIndex={-1}
      className="outline-none"
    >
      {children}
    </SectionTitle>
  )
  if (!description) return question
  return (
    <div className="flex flex-col gap-1">
      {question}
      <div className="text-sm text-muted-foreground">{description}</div>
    </div>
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
