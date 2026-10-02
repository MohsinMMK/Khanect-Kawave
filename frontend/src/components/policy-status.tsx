import type { ReactNode } from "react"

import { cn } from "cn"

export function PolicyStatus({
  status,
  children,
  className,
}: {
  status: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      aria-label="Policy status"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 border-y py-2 text-sm",
        className
      )}
    >
      <div className="flex flex-wrap items-center gap-2 font-medium">
        {status}
      </div>
      <details className="text-muted-foreground">
        <summary className="cursor-pointer underline underline-offset-4">
          Details
        </summary>
        <div className="mt-2 max-w-prose leading-normal">{children}</div>
      </details>
    </section>
  )
}
