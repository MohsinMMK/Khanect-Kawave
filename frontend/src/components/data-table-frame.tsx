import { useCallback, useRef, type ReactNode } from "react"
import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area"

import { TableScrollContext } from "@/hooks/use-reset-table-scroll"
import { useSettling } from "@/hooks/use-settling"
import { Frame, FrameFooter, FramePanel } from "@/components/ui/frame"
import { ScrollBar } from "@/components/ui/scroll-area"
import { tableScrollerClasses } from "@/components/ui/table"
import { cn } from "@/lib/utils"

/**
 * The frame of a register's table, built from coss's Frame: the table sits in
 * a `FramePanel` with no padding (the stacked-panel pattern) and the pager
 * bar rests in the `FrameFooter` under it. The frame fills the height the
 * page leaves (index.css gives the page that height while a frame is on it),
 * scrolls the table sideways and, if needed, up and down with the column
 * headings staying in view, and its scrollbars are the Scroll Area's (no
 * track, a soft thumb) drawn over the panel's edge. Keyboard users reach the
 * scroll area with Tab. Put a `Table` with `grid` and `inFrame` inside.
 * Inside `SettlingRows` the scroll area turns busy and dimmed while the next
 * rows load, and only its rows turn inert (`TableBody`), so a column heading
 * or pager control you pressed keeps keyboard focus.
 */
export function DataTableFrame({
  label,
  pinStart = false,
  scrollHint = false,
  sideways = true,
  pager,
  className,
  children,
}: {
  /** Names the scroll area for screen readers (the table's caption). */
  label?: string
  /** The table keeps its first column in view (see `Table`'s `pinStart`). */
  pinStart?: boolean
  scrollHint?: boolean
  /** Off for a `RecordList`, whose rows always fit the width. */
  sideways?: boolean
  /** The `TablePager` in the frame's footer. */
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
    <Frame data-slot="table-fit-group" className="min-h-0 min-w-0 flex-1">
      <FramePanel
        variant="flush"
        className="flex min-h-40 min-w-0 flex-1 flex-col"
      >
        <ScrollAreaPrimitive.Root
          data-slot="table-fit-area"
          className={cn(
            "relative min-h-0 min-w-0 flex-1 rounded-xl",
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
              !sideways && "overflow-x-hidden!",
              tableScrollerClasses({ scrollHint, pinStart })
            )}
          >
            {children}
          </ScrollAreaPrimitive.Viewport>
          <ScrollBar />
          {sideways ? <ScrollBar orientation="horizontal" /> : null}
          <ScrollAreaPrimitive.Corner />
        </ScrollAreaPrimitive.Root>
      </FramePanel>
      {pager ? (
        <FrameFooter variant="compact" className="shrink-0">
          <TableScrollContext value={toTop}>{pager}</TableScrollContext>
        </FrameFooter>
      ) : null}
    </Frame>
  )
}
