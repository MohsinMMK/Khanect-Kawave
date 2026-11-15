import { Money03Icon } from "@hugeicons/core-free-icons"

import { DatabaseReadCell } from "@/components/database/database-cells"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"

/** A report's money column: read only, end-aligned, summed in the footer. */
export function amountColumn<R>(
  id: string,
  label: string,
  amount: (row: R) => string
): DatabaseColumn<R> {
  return {
    id,
    label,
    icon: Money03Icon,
    width: 150,
    numeric: true,
    money: true,
    // Accounting figures keep their names and always show (and download
    // under their own label).
    locked: true,
    sortable: true,
    value: (row) => Number(amount(row)),
    preview: (row) => <MoneyText value={amount(row)} />,
    cell: (row) => (
      <DatabaseReadCell numeric>
        <MoneyText value={amount(row)} />
      </DatabaseReadCell>
    ),
  }
}
