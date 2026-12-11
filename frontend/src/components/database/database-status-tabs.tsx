import { useLayoutEffect, useState } from "react"
import { cn } from "cn"

import { DatabaseTabList, DatabaseTabs } from "@/components/ui/database"
import { formatCount } from "@/lib/money"

/** One status tab: a fixed slice of the register, with its count. */
export type DatabaseStatusTab = {
  value: string
  label: string
  /** Every record in the slice; null or left out while unknown (no number). */
  count?: number | null
}

/**
 * A register's status tabs (`statusTabs` on `DatabaseRegisterPage`; owner
 * decision, 12 Dec 2026, Invoices and Quotes): All, Drafts, Sent and so on,
 * each with the server's count. They take the saved view tabs' place in the
 * database bar; the saved views stay in the View settings menu. A tab
 * narrows the open view; it is not a view of its own.
 */
export type DatabaseStatusTabs = {
  /** What the tabs choose, read aloud ("Invoice status"). */
  label: string
  tabs: readonly DatabaseStatusTab[]
  value: string
  onChange: (value: string) => void
}

/** The tabs: coss's tray with a raised button for the open one. */
export function StatusTabs({
  label,
  tabs,
  value,
  onChange,
}: DatabaseStatusTabs) {
  const [list, setList] = useState<HTMLDivElement | null>(null)
  // The open tab stays in sight when the row scrolls (phones).
  useLayoutEffect(() => {
    list
      ?.querySelector<HTMLElement>("[aria-selected=true]")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
  }, [list, value])
  return (
    <DatabaseTabs>
      <DatabaseTabList
        ref={setList}
        role="tablist"
        aria-label={label}
        data-slot="database-status-tabs"
        className="items-center gap-0.5"
      >
        {tabs.map((tab) => {
          const active = tab.value === value
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(tab.value)}
              onKeyDown={(event) => {
                const rtl = document.dir === "rtl"
                const step =
                  event.key === (rtl ? "ArrowLeft" : "ArrowRight")
                    ? 1
                    : event.key === (rtl ? "ArrowRight" : "ArrowLeft")
                      ? -1
                      : 0
                if (!step) return
                event.preventDefault()
                const index = tabs.findIndex((other) => other.value === value)
                const next = tabs[(index + step + tabs.length) % tabs.length]
                onChange(next.value)
                const buttons =
                  event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
                    "[role=tab]"
                  )
                buttons?.[tabs.indexOf(next)]?.focus()
              }}
              className={cn(
                "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {tab.label}{" "}
              {typeof tab.count === "number" ? (
                <span
                  data-slot="status-tab-count"
                  className="text-xs text-muted-foreground tabular-nums"
                >
                  {formatCount(tab.count)}
                </span>
              ) : null}
            </button>
          )
        })}
      </DatabaseTabList>
    </DatabaseTabs>
  )
}
