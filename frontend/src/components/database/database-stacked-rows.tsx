import type { MouseEvent, ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon, ArrowUp01Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  DatabaseOpenButton,
  DatabasePropertyValue,
  DatabaseRowCheckbox,
} from "@/components/ui/database"
import { cn } from "@/lib/utils"

import type { DatabaseColumn, DatabaseRowProps } from "./database-model"

/*
 * A lines or inline table on a phone (below 36rem, `useStackedRows`): each
 * row stacks, its name first and then each shown column as a labelled row,
 * so nothing scrolls sideways. The row's own controls sit beside its name:
 * the tick box, Move up and Move down (`onMove`, as the table's handle
 * does), and Open.
 */
export function DatabaseStackedRows<R>({
  label,
  columns,
  rows,
  rowId,
  rowLabel,
  rowProps,
  empty,
  peekId = null,
  onOpen,
  selected = [],
  onSelect,
  onMove,
  after,
}: {
  label: string
  /** The view's shown columns, the name column first. */
  columns: readonly DatabaseColumn<R>[]
  rows: readonly R[]
  rowId: (row: R) => string
  /** The row's name, for "Move {name} up", "Select {name}". */
  rowLabel: (row: R, index: number) => string
  rowProps?: (row: R) => DatabaseRowProps
  empty: ReactNode
  peekId?: string | null
  onOpen?: (row: R) => void
  selected?: readonly string[]
  onSelect?: (ids: string[]) => void
  /** `to` is the row's new place among the others. */
  onMove?: (id: string, to: number) => void
  /** Under the rows, such as "Add line". */
  after?: ReactNode
}) {
  const [title, ...rest] = columns
  const movable = Boolean(onMove) && rows.length > 1

  /**
   * Moves a row by one. At the first or last place the pressed button turns
   * off, so the keyboard goes to the other one.
   */
  function move(event: MouseEvent<HTMLButtonElement>, id: string, to: number) {
    const button = event.currentTarget
    onMove?.(id, to)
    requestAnimationFrame(() => {
      if (!button.disabled) return
      button.parentElement
        ?.querySelector<HTMLButtonElement>("button[data-move]:not(:disabled)")
        ?.focus()
    })
  }

  return (
    <section
      data-slot="database-stacked"
      aria-label={label}
      className="overflow-hidden rounded-lg border"
    >
      <ul className="flex flex-col">
        {rows.map((row, at) => {
          const id = rowId(row)
          const name = rowLabel(row, at) || "Untitled"
          const peeked = peekId === id
          return (
            <li
              key={id}
              {...rowProps?.(row)}
              data-row={id}
              aria-current={peeked || undefined}
              className={cn(
                "group/row relative flex flex-col gap-0.5 border-b py-1 print:break-inside-avoid",
                peeked && "bg-accent"
              )}
            >
              <div
                className={cn(
                  "flex min-w-0 items-start gap-1",
                  onSelect && "ps-2",
                  // Room for Open; phones show its icon alone.
                  onOpen && "max-md:pe-9 md:pe-16"
                )}
              >
                {onSelect ? (
                  <span className="flex h-9 items-center">
                    <DatabaseRowCheckbox
                      aria-label={`Select ${name}`}
                      reveal
                      checked={selected.includes(id)}
                      onCheckedChange={(checked) =>
                        onSelect(
                          checked
                            ? [...selected, id]
                            : selected.filter((other) => other !== id)
                        )
                      }
                    />
                  </span>
                ) : null}
                <div className="flex min-w-0 flex-1">
                  {title ? title.cell(row, true) : null}
                </div>
                {movable ? (
                  <span className="flex shrink-0 items-center pe-1 pt-0.5 print:hidden">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      data-move="up"
                      aria-label={`Move ${name} up`}
                      disabled={at === 0}
                      onClick={(event) => move(event, id, at - 1)}
                    >
                      <HugeiconsIcon icon={ArrowUp01Icon} aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      data-move="down"
                      aria-label={`Move ${name} down`}
                      disabled={at === rows.length - 1}
                      onClick={(event) => move(event, id, at + 1)}
                    >
                      <HugeiconsIcon
                        icon={ArrowDown01Icon}
                        aria-hidden="true"
                      />
                    </Button>
                  </span>
                ) : null}
                {onOpen ? (
                  <DatabaseOpenButton
                    aria-label={`Open ${name}`}
                    onClick={() => onOpen(row)}
                  />
                ) : null}
              </div>
              {rest.map((column) => (
                <div
                  key={column.id}
                  data-col={column.id}
                  className="flex items-start gap-1 px-1"
                >
                  <span className="flex h-9 w-32 shrink-0 items-center gap-2 px-1.5 text-sm text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0">
                    <HugeiconsIcon icon={column.icon} aria-hidden="true" />
                    <span className="truncate">{column.label}</span>
                  </span>
                  <DatabasePropertyValue wrap>
                    {column.cell(row, true)}
                  </DatabasePropertyValue>
                </div>
              ))}
            </li>
          )
        })}
        {rows.length === 0 ? (
          <li className="flex min-h-9 items-center border-b px-3 text-muted-foreground">
            {empty}
          </li>
        ) : null}
      </ul>
      {after ? <div className="-mb-px print:hidden">{after}</div> : null}
    </section>
  )
}
