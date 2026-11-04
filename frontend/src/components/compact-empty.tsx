import type { ComponentProps, ReactNode } from "react"

import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"

/** A small empty message, words only, inside a card, sheet or panel. */
export function CompactEmpty({
  kind,
  children,
}: {
  kind?: ComponentProps<typeof Empty>["kind"]
  children: ReactNode
}) {
  return (
    <Empty variant="compact" kind={kind}>
      <EmptyHeader>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
