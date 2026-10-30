import { useCallback, useRef, type ReactNode } from "react"
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area"

import { TableScrollContext } from "@/hooks/use-reset-table-scroll"
import { useSettling } from "@/hooks/use-settling"
import { ScrollBar } from "@/components/ui/scroll-area"
import { tableScrollerClasses } from "@/components/ui/table"
import { cn } from "@/lib/utils"

/**
 * The frame of a register's table: it fills the height the page leaves
 * (index.css gives the page that height while a frame is on it), draws the
 * table's outer line, scrolls the table sideways and, if needed, up and down
 * with the column headings staying in view, and carries the pager bar under
 * it. Its scrollbars are the Scroll Area's (no track, a soft thumb), drawn
 * over the table's edge. Keyboard users reach the scroll area with Tab. Put a `Table` with
 * `grid` and `inFrame` inside. Inside `SettlingRows` the scroll area turns
 * busy and dimmed while the next rows load, and only its rows turn inert
 * (`TableBody`), so a column heading or pager control you pressed keeps
 * keyboard focus.
 */
export function DataTableFrame({
  label,
  pinStart = false,
  scrollHint = false,
  pager,
  className,
  children,
}: {
  /** Names the scroll area for screen readers (the table's caption). */
  label?: string
  /** The table keeps its first column in view (see `Table`'s `pinStart`). */
  pinStart?: boolean
  scrollHint?: boolean
  /** The `TablePager` under the frame. */
  pager?: ReactNode
  className?: string
  children: ReactNode
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const toTop = useCallback(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [])
  const settling = useSettling()
  return (
    <div
      data-slot="table-fit-group"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
    >
      <ScrollAreaPrimitive.Root
        data-slot="table-fit-area"
        className={cn(
          "relative min-h-40 min-w-0 flex-1 rounded-xl border",
          className
        )}
      >
        <ScrollAreaPrimitive.Viewport
          ref={scroller}
          data-slot="table-fit"
          role={label ? "region" : undefined}
          aria-label={label}
          aria-busy={settling || undefined}
          tabIndex={0}
          className={cn(
            "size-full rounded-xl",
            settling && "opacity-60",
            tableScrollerClasses({ scrollHint, pinStart })
          )}
        >
          {children}
        </ScrollAreaPrimitive.Viewport>
        <ScrollBar />
        <ScrollBar orientation="horizontal" />
        <ScrollAreaPrimitive.Corner />
      </ScrollAreaPrimitive.Root>
      <TableScrollContext value={toTop}>{pager}</TableScrollContext>
    </div>
  )
}
