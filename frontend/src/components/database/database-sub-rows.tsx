import type { KeyboardEvent } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"

import { cn } from "@/lib/utils"

/**
 * The fold button and folded count of nesting in the shared table
 * (DESIGN.md "Database views", Sub-items). The contract is in
 * `database-model.ts` (`DatabaseTree`, `DatabaseRowDetail`) and
 * `.local/db-tree-contract`; the lines the table draws come from
 * `database-tree.ts`.
 */

/**
 * The chevron at the start of a row's name that shows its children or its
 * inner area. It sits at `--fold-start` (set per depth by the table).
 */
export function DatabaseFoldButton({
  open,
  count,
  name,
  noun,
  onToggle,
}: {
  open: boolean
  /** Unknown until a lazy branch loads: "Show the models of Galaxy". */
  count?: number
  /** The row's name ("Galaxy S24"). */
  name: string
  noun: readonly [string, string]
  onToggle: (open: boolean) => void
}) {
  const what = count === 1 ? noun[0] : noun[1]
  const how = count === undefined ? "" : `${count} `
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${open ? "Hide" : "Show"} the ${how}${what} of ${name}`}
      onClick={() => onToggle(!open)}
      onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
        const rtl = document.dir === "rtl"
        const forward = rtl ? "ArrowLeft" : "ArrowRight"
        const back = rtl ? "ArrowRight" : "ArrowLeft"
        if (event.key === forward && !open) {
          event.preventDefault()
          onToggle(true)
        } else if (event.key === back && open) {
          event.preventDefault()
          onToggle(false)
        }
      }}
      className="absolute start-(--fold-start) top-1.5 z-10 flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:top-1 pointer-coarse:before:absolute pointer-coarse:before:-inset-1.5"
    >
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        className={cn(
          "size-4 transition-transform duration-(--duration-quick) rtl:-scale-x-100",
          open && "rotate-90 rtl:-rotate-90"
        )}
        aria-hidden="true"
      />
    </button>
  )
}

/** A folded row's child count after its name, quiet like Notion's. */
export function DatabaseSubRowCount({
  count,
  noun,
  hidden,
}: {
  count?: number
  noun: readonly [string, string]
  /** Hidden while Open shows, so the two never overlap. */
  hidden: boolean
}) {
  if (!count) return null
  return (
    <span
      className={cn(
        "flex shrink-0 pe-2 text-xs text-muted-foreground tabular-nums",
        hidden && "group-hover/row:hidden pointer-coarse:hidden"
      )}
    >
      {count}
      <span className="sr-only"> {count === 1 ? noun[0] : noun[1]}</span>
    </span>
  )
}
