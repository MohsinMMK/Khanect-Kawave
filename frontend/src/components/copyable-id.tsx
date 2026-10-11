import type { ReactNode } from "react"

export function CopyableId({
  value,
  label = "Support reference",
  children,
}: {
  value: string
  label?: string
  children?: ReactNode
}) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        Technical details
      </summary>
      <p className="mt-2 font-mono text-xs break-all">
        <span className="font-sans text-muted-foreground">{label}: </span>
        {value}
      </p>
      {children}
    </details>
  )
}
