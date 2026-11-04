import { useMemo, useState } from "react"
import { toast } from "@/lib/toast"

import type { RecordsTableColumnMenu } from "@/components/records-table"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import {
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"

import type { RegisterSpec } from "./catalog-register-model"

// ---------------------------------------------------------------------------
// Register layout: the viewer's columns, their order and the sort, with the
// Display menu and column header menu, as on the customer register.

export function useRegisterLayout<C extends string, K extends string>(
  spec: RegisterSpec<C, K>
) {
  const { hidden, toggle } = useStoredHiddenColumns(
    spec.hiddenKey,
    spec.optionalIds,
    spec.defaultHidden
  )
  const { order, move } = useStoredColumnOrder(spec.orderKey, spec.columnIds)
  const [sort, setSort] = useState(spec.defaultSort)
  const shownIds = useMemo(
    () => order.filter((id) => !hidden.includes(id)),
    [hidden, order]
  )
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setSort(next ? { key: key as K, direction: next } : spec.defaultSort),
    onMove: (id, offset) => move(id as C, offset, shownIds),
    onHide: (id) => {
      const column = id as C
      toggle(column, false)
      const label =
        spec.optional.find((item) => item.id === column)?.label ?? "Column"
      toast(`${label} hidden.`, {
        description: "Show it again from Display.",
        action: { label: "Show again", onClick: () => toggle(column, true) },
      })
    },
  }
  const display = (
    <RegisterDisplayMenu<K, C>
      sortKey={sort.key}
      direction={sort.direction}
      options={spec.sortOptions}
      onSortChange={(key, direction) => setSort({ key, direction })}
      columns={spec.optional}
      hiddenColumns={hidden}
      onToggleColumn={toggle}
    />
  )
  return { shownIds, sort, columnMenu, display }
}
