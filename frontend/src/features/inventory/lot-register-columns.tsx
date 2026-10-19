import { HugeiconsIcon } from "@hugeicons/react"
import { Tag01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import type { RecordsTableColumn } from "@/components/records-table"
import { StatusDot, TextCell } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { displayQuantity } from "@/lib/money"
import type { LotRegisterRow } from "@/lib/types"
import { formatOccurredAt } from "./stock-movement-display"
import {
  lotItemName,
  lotPlacesSummary,
  lotStatus,
  type LotColumn,
} from "./lot-register-model"

/** Every Batches & expiry List column by id; the viewer's choices pick from it. */
export function lotColumns(
  onOpen: (row: LotRegisterRow) => void
): Record<LotColumn, RecordsTableColumn<LotRegisterRow>> {
  return {
    batch: {
      id: "batch",
      header: "Batch number",
      sortKey: "batch",
      cell: (row) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
          <IconTile size="sm">
            <HugeiconsIcon icon={Tag01Icon} aria-hidden="true" />
          </IconTile>
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="max-w-full min-w-0 shrink whitespace-nowrap"
            aria-label={`Show batch ${row.supplier_lot_code}`}
            title={row.supplier_lot_code}
            onClick={() => onOpen(row)}
          >
            <bdi className="min-w-0 truncate">{row.supplier_lot_code}</bdi>
          </Button>
        </span>
      ),
    },
    item: {
      id: "item",
      header: "Item",
      sortKey: "item",
      hideable: true,
      cell: (row) => <TextCell value={lotItemName(row)} />,
    },
    sku: {
      id: "sku",
      header: "Item code",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.sku} />,
    },
    expiry: {
      id: "expiry",
      header: "Expiry",
      sortKey: "expiry",
      hideable: true,
      cell: (row) => (
        <TextCell
          value={row.expiry_date ? formatBusinessDate(row.expiry_date) : ""}
        />
      ),
    },
    quantity: {
      id: "quantity",
      header: "Quantity",
      numeric: true,
      width: "compact",
      sortKey: "quantity",
      hideable: true,
      cell: (row) => <bdi dir="ltr">{displayQuantity(row.quantity)}</bdi>,
    },
    status: {
      id: "status",
      header: "Status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => {
        const status = lotStatus(row.status)
        return <StatusDot tone={status.tone}>{status.label}</StatusDot>
      },
    },
    location: {
      id: "location",
      header: "Location",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={lotPlacesSummary(row.locations)} />,
    },
    supplier: {
      id: "supplier",
      header: "Supplier",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.supplier_name ?? ""} />,
    },
    created: {
      id: "created",
      header: "Received",
      sortKey: "created",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatOccurredAt(row.created_at),
    },
  }
}
