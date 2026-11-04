import type { ReactNode } from "react"

import {
  factSaid,
  rowClickTarget,
  type RecordListFacts,
} from "@/components/record-list-model"
import { useSettling } from "@/hooks/use-settling"
import { cn } from "@/lib/utils"

function Fact({ header, children }: { header: string; children: ReactNode }) {
  return (
    <>
      <span className="sr-only">{header}: </span>
      {children}
    </>
  )
}

/**
 * A register's List view: short rows that say two or three things about each
 * record, one column on a phone and more as the frame widens. Nothing here
 * scrolls sideways; long words truncate. Sits in `DataTableFrame` with
 * `sideways={false}`, in place of the table.
 */
export function RecordList<T extends { id: string }>({
  rows,
  facts,
  caption,
  onRowClick,
  selectedRowId,
  rowActions,
  footer,
}: {
  rows: readonly T[]
  facts: RecordListFacts<T>
  caption?: string
  onRowClick?: (row: T) => void
  selectedRowId?: string
  rowActions?: (row: T) => ReactNode
  footer?: ReactNode
}) {
  const settling = useSettling()
  return (
    <div className="@container">
      {/* The last rule of each row lies under the frame's own edge. */}
      <ul
        data-slot="record-list"
        aria-label={caption}
        inert={settling || undefined}
        className="-me-px -mb-px grid min-w-0 grid-cols-1 @2xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4"
      >
        {rows.map((row) => {
          const selected = selectedRowId === row.id
          const details = facts.details
            .map((fact) => ({ fact, node: fact.cell(row) }))
            .filter(({ node }) => factSaid(node))
          const value = facts.value?.cell(row)
          const status = facts.status?.cell(row)
          return (
            <li
              key={row.id}
              data-slot="record-list-entry"
              data-state={selected ? "selected" : undefined}
              aria-current={selected ? "true" : undefined}
              className={cn(
                "relative flex min-h-14 min-w-0 items-center gap-3 border-e border-b record-row-tint px-3 py-2 transition-colors",
                onRowClick && "cursor-pointer"
              )}
              onClick={
                onRowClick
                  ? (event) => {
                      if (rowClickTarget(event)) onRowClick(row)
                    }
                  : undefined
              }
            >
              {facts.media ? (
                <span className="shrink-0">{facts.media(row)}</span>
              ) : null}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="min-w-0 truncate text-sm font-medium">
                  {facts.title.cell(row)}
                </div>
                {details.length ? (
                  <div className="flex min-w-0 items-baseline gap-1 text-xs whitespace-nowrap text-muted-foreground">
                    {details.map(({ fact, node }, index) => (
                      <span key={fact.header} className="contents">
                        {index > 0 ? <span aria-hidden="true">·</span> : null}
                        <span className="min-w-0 truncate">
                          <Fact header={fact.header}>{node}</Fact>
                        </span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              {factSaid(value) || factSaid(status) ? (
                <div className="flex max-w-[45%] shrink-0 flex-col items-end gap-0.5 text-end whitespace-nowrap">
                  {facts.value && factSaid(value) ? (
                    <div className="max-w-full truncate text-sm tabular-nums">
                      <Fact header={facts.value.header}>{value}</Fact>
                    </div>
                  ) : null}
                  {facts.status && factSaid(status) ? (
                    <div className="max-w-full truncate text-xs">
                      <Fact header={facts.status.header}>{status}</Fact>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {rowActions ? (
                <div className="shrink-0">{rowActions(row)}</div>
              ) : null}
            </li>
          )
        })}
      </ul>
      {footer ? (
        <div className="border-t px-3 py-2 text-sm font-medium">{footer}</div>
      ) : null}
    </div>
  )
}
