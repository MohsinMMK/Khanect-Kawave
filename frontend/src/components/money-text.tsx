import type { ComponentProps } from "react"
import { cn } from "cn"
import { formatQar } from "@/lib/money"

export function MoneyText({ value }: { value: string }) {
  return <span className="font-medium tabular-nums">{formatQar(value)}</span>
}

/**
 * A key total (DESIGN.md `figure-lg`): DM Sans, tabular numerals, one size.
 * Callers pass the formatted value and keep their own layout and tone.
 */
export function AmountFigure({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="amount-figure"
      className={cn(
        "text-2xl font-medium tracking-tight break-words tabular-nums",
        className
      )}
      {...props}
    />
  )
}
