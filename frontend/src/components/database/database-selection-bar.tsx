import type { ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import { DatabaseSelectionFrame } from "@/components/ui/database"

/*
 * Notion's bar for the rows ticked in a view: the count, Clear, then the
 * page's actions for all of them (ghost small buttons whose words hide on
 * a phone, see `DatabaseSelectionAction`).
 */

export function DatabaseSelectionBar({
  count,
  noun,
  onClear,
  inline = false,
  children,
}: {
  count: number
  /** What a row is, singular and plural: ["customer", "customers"]. */
  noun: readonly [string, string]
  onClear: () => void
  /** In the flow under an inline table (`DatabaseInlineTable`). */
  inline?: boolean
  children?: ReactNode
}) {
  if (count === 0) return null
  return (
    <DatabaseSelectionFrame
      inline={inline}
      aria-label={`${count} ${count === 1 ? noun[0] : noun[1]} selected`}
    >
      <span className="px-2 text-sm font-medium whitespace-nowrap tabular-nums">
        {count} selected
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Clear the selection"
        onClick={onClear}
      >
        <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
      </Button>
      {children ? (
        <>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
          {children}
        </>
      ) : null}
    </DatabaseSelectionFrame>
  )
}

/** One action in the selection bar: an icon, with its word from tablets up. */
export function DatabaseSelectionAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: Parameters<typeof HugeiconsIcon>[0]["icon"]
  label: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      onClick={onClick}
    >
      <HugeiconsIcon icon={icon} aria-hidden="true" />
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  )
}
