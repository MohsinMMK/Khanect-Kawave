import { useState } from "react"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fetchDiningTables } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import type { DiningTable } from "@/lib/types"

const TABLE_LABEL_MAX = 40

/** What a table's chip says about an open order on it. */
function openOrderText(orderNumber: number | null) {
  return orderNumber === null ? "Open order" : `Order ${orderNumber}`
}

/** The plan's tables by area, in plan order; tables without an area last. */
function tablesByArea(plan: readonly DiningTable[]) {
  const areas = new Map<string, DiningTable[]>()
  for (const table of plan) {
    const area = table.area ?? ""
    areas.set(area, [...(areas.get(area) ?? []), table])
  }
  return [...areas.entries()].sort(([a], [b]) =>
    a === "" ? 1 : b === "" ? -1 : 0
  )
}

/**
 * The Table control in Sell (owner direction, 5 Dec 2026). With a table plan
 * (Settings › Tables) it is a button showing the chosen table; pressing it
 * opens the plan's tables as chips by area, with their seats, and a field
 * for a table that is not on the plan. A table with another open dine-in
 * order says so on its chip (its order number once sent), matched without
 * case as Home counts open tables; it can still be chosen. Without a plan
 * it is a plain field. Orders keep the table as text.
 */
export function SellTablePicker({
  id,
  value,
  disabled,
  openOrders,
  onOpen,
  onChange,
}: {
  id: string
  value: string
  disabled?: boolean
  /** Other open dine-in orders by lower-cased table, with their numbers. */
  openOrders?: ReadonlyMap<string, number | null>
  /** Runs as the list opens, to refresh the open orders. */
  onOpen?: () => void
  onChange: (value: string) => void
}) {
  const tables = useQuery({
    queryKey: keys.diningTables,
    queryFn: fetchDiningTables,
    staleTime: STALE.reference,
  })
  const plan = tables.data ?? []
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState("")

  if (!plan.length)
    return (
      <Input
        id={id}
        autoComplete="off"
        maxLength={TABLE_LABEL_MAX}
        dir="auto"
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    )

  const chosen = plan.find((table) => table.label === value)
  const areas = tablesByArea(plan)
  const named = areas.some(([area]) => area !== "")
  function choose(label: string) {
    onChange(label)
    setOpen(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        // A table typed earlier that is not on the plan opens in the field.
        if (next) {
          setTyped(value && !chosen ? value : "")
          onOpen?.()
        }
      }}
    >
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            // A label names a button over its text; say the chosen table too.
            aria-label={value ? `Table, ${value}` : "Table"}
            disabled={disabled}
            className="w-full min-w-0 justify-between"
          />
        }
      >
        <span
          dir="auto"
          className={
            value
              ? "min-w-0 truncate"
              : "min-w-0 truncate text-muted-foreground"
          }
        >
          {value || "Choose"}
        </span>
        <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverPopup align="start" className="w-72">
        <div className="flex flex-col gap-3">
          {areas.map(([area, inArea]) => (
            <div key={area} className="flex flex-col gap-2">
              {named ? (
                <p className="text-xs text-muted-foreground">
                  {area || "Other tables"}
                </p>
              ) : null}
              <ToggleGroup
                aria-label={area ? `Tables, ${area}` : "Tables"}
                variant="choice-chip"
                size="choice-chip"
                className="flex-wrap justify-start"
                value={chosen && (chosen.area ?? "") === area ? [value] : []}
                onValueChange={(next: string[]) => {
                  // Pressing the chosen table again keeps it.
                  const label = next[0]
                  choose(label ?? value)
                }}
              >
                {inArea.map((table) => {
                  const seats = table.seats
                    ? `${table.seats} ${table.seats === 1 ? "seat" : "seats"}`
                    : null
                  const open = openOrders?.has(table.label.toLowerCase())
                    ? openOrderText(
                        openOrders.get(table.label.toLowerCase()) ?? null
                      )
                    : null
                  return (
                    <ToggleGroupItem
                      key={table.id}
                      value={table.label}
                      aria-label={
                        seats || open
                          ? [table.label, seats, open?.toLowerCase()]
                              .filter(Boolean)
                              .join(", ")
                          : undefined
                      }
                    >
                      <span dir="auto">{table.label}</span>
                      {seats ? (
                        <span className="text-xs tabular-nums opacity-72">
                          {seats}
                        </span>
                      ) : null}
                      {open ? (
                        <span className="text-xs text-warning-foreground tabular-nums">
                          {open}
                        </span>
                      ) : null}
                    </ToggleGroupItem>
                  )
                })}
              </ToggleGroup>
            </div>
          ))}
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              const label = typed.trim()
              if (label) choose(label)
            }}
          >
            <Input
              aria-label="Another table"
              placeholder="Another table"
              autoComplete="off"
              dir="auto"
              maxLength={TABLE_LABEL_MAX}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={!typed.trim()}>
              Use
            </Button>
          </form>
          {value ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => choose("")}
            >
              No table
            </Button>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  )
}
