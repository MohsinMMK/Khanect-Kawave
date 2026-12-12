import { useLayoutEffect, useState } from "react"

import { DatabaseTabs } from "@/components/ui/database"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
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
      <Tabs
        value={value}
        onValueChange={(next) => onChange(String(next))}
        className="min-w-0"
      >
        <TabsList ref={setList} variant="scroll" aria-label={label}>
          {tabs.map((tab) => (
            <TabsTab key={tab.value} value={tab.value}>
              {/* The space keeps "Sent 4" one name aloud; the tab's own gap
                  sets them apart on screen. */}
              {tab.label}{" "}
              {typeof tab.count === "number" ? (
                <span
                  data-slot="status-tab-count"
                  className="text-xs text-muted-foreground tabular-nums"
                >
                  {formatCount(tab.count)}
                </span>
              ) : null}
            </TabsTab>
          ))}
        </TabsList>
      </Tabs>
    </DatabaseTabs>
  )
}
