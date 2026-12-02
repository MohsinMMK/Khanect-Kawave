import { useQuery } from "@tanstack/react-query"

import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "@/components/ui/autocomplete"
import { fetchDiningTables } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import type { DiningTable } from "@/lib/types"

/** "Terrace · 4 seats" under a table's name in the list. */
function tableHint(table: DiningTable) {
  return [
    table.area,
    table.seats ? `${table.seats} ${table.seats === 1 ? "seat" : "seats"}` : "",
  ]
    .filter(Boolean)
    .join(" · ")
}

/**
 * The Table field in Sell: offers the shop's table plan (Settings › Tables)
 * and still takes any name typed, so a shop without a plan, or a table that
 * is not on it, keeps working. Orders keep the table as text.
 */
export function SellTablePicker({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string
  value: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const tables = useQuery({
    queryKey: keys.diningTables,
    queryFn: fetchDiningTables,
    staleTime: STALE.reference,
  })
  const plan = tables.data ?? []
  const hints = new Map(plan.map((table) => [table.label, tableHint(table)]))
  return (
    <Autocomplete
      items={plan.map((table) => table.label)}
      value={value}
      onValueChange={(next: string) => onChange(next)}
    >
      <AutocompleteInput
        id={id}
        autoComplete="off"
        maxLength={40}
        dir="auto"
        disabled={disabled}
        showTrigger={plan.length > 0}
      />
      {plan.length ? (
        <AutocompletePopup>
          <AutocompleteList>
            {(label: string) => (
              <AutocompleteItem key={label} value={label}>
                <span className="flex min-w-0 flex-col">
                  <span dir="auto">{label}</span>
                  {hints.get(label) ? (
                    <span className="text-xs text-muted-foreground">
                      {hints.get(label)}
                    </span>
                  ) : null}
                </span>
              </AutocompleteItem>
            )}
          </AutocompleteList>
        </AutocompletePopup>
      ) : null}
    </Autocomplete>
  )
}
