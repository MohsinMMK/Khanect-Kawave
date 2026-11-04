import type { ReactNode } from "react"

import { MoneyText } from "@/components/money-text"
import { TaskActionBar } from "@/components/task-action-bar"

/** The document editor's phone action bar: the total beside the main action. */
export function DocumentEditorTotalBar({
  total,
  primary,
}: {
  /** Null until the draft has a total to show. */
  total: string | null
  primary: ReactNode
}) {
  return (
    <div className="md:hidden">
      <TaskActionBar layout="paired">
        <span className="flex flex-col px-2 text-sm">
          <span className="text-xs text-muted-foreground">Total</span>
          {total ? <MoneyText value={total} /> : "—"}
        </span>
        {primary}
      </TaskActionBar>
    </div>
  )
}
