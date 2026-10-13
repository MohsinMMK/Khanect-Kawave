import type { ReactNode } from "react"
import { RecordPanel } from "@/components/ui/record-panel"

export function PostingReview({
  items,
  warning,
}: {
  items: { label: string; value: ReactNode }[]
  warning?: ReactNode
}) {
  return (
    <RecordPanel
      render={<section />}
      aria-label="Check before saving"
      padding="sm"
      spacing="compact"
      className="flex flex-col"
    >
      <p className="font-medium">Check before saving</p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <div key={item.label} className="flex min-w-0 flex-col gap-1">
            <dt className="text-sm text-muted-foreground">{item.label}</dt>
            <dd className="text-sm">{item.value}</dd>
          </div>
        ))}
      </dl>
      {warning}
    </RecordPanel>
  )
}
