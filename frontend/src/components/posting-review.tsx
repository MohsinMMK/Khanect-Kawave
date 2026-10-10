import type { ReactNode } from "react"

export function PostingReview({
  items,
  warning,
}: {
  items: { label: string; value: ReactNode }[]
  warning?: ReactNode
}) {
  return (
    <section
      aria-label="Check before posting"
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
    >
      <p className="font-medium">Check before posting</p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <div key={item.label} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-sm text-muted-foreground">{item.label}</dt>
            <dd className="text-sm">{item.value}</dd>
          </div>
        ))}
      </dl>
      {warning}
    </section>
  )
}
