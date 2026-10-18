import type { ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

/**
 * The quote's facts as icon rows (label at the start, value at the end), the
 * same on the register's side panel and the opened quote.
 */
export function QuoteFacts({ children }: { children: ReactNode }) {
  return (
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 text-sm">
      {children}
    </dl>
  )
}

export function QuoteFact({
  icon,
  label,
  children,
}: {
  icon: IconSvgElement
  label: string
  children: ReactNode
}) {
  return (
    <>
      <dt className="flex items-center gap-2 text-muted-foreground">
        <HugeiconsIcon icon={icon} aria-hidden="true" className="size-4" />
        {label}
      </dt>
      <dd className="min-w-0 text-end break-words">{children}</dd>
    </>
  )
}

/** The staff-only memo; never printed or sent to the customer. */
export function QuoteInternalMemo({ memo }: { memo: string }) {
  if (!memo.trim()) return null
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 className="text-sm font-medium">Internal memo</h3>
      <p
        dir="auto"
        className="text-sm break-words whitespace-pre-line text-muted-foreground"
      >
        {memo}
      </p>
    </div>
  )
}
