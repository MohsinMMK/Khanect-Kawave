import { HugeiconsIcon } from "@hugeicons/react"
import { Package01Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import type { RecordsTableColumn } from "@/components/records-table"
import { StatusDot, TextCell } from "@/components/register-cells"
import { Button, buttonVariants } from "@/components/ui/button"
import type { StockMovement } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  movementDirection,
  movementLabel,
  movementLocation,
  movementQuantity,
} from "./stock-movement-display"
import { formatQatar } from "@/lib/qatar"
import {
  movementItemName,
  movementSource,
  type MovementColumn,
} from "./stock-movement-model"

/** Every Stock history List column by id; the viewer's choices pick from it. */
export function movementColumns({
  onOpen,
  deviceLabel,
}: {
  onOpen: (row: StockMovement) => void
  /** Names a device by IMEI or serial number, never its record id. */
  deviceLabel: (deviceId: string) => string
}): Record<MovementColumn, RecordsTableColumn<StockMovement>> {
  return {
    item: {
      id: "item",
      header: "Item",
      cell: (row) => {
        const itemName = movementItemName(row)
        return (
          <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
            <IconTile size="sm">
              <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
            </IconTile>
            <Button
              type="button"
              variant="link"
              size="text-link"
              className="max-w-full min-w-0 shrink whitespace-nowrap"
              aria-label={`Show stock history for ${itemName} on ${formatQatar(row.occurred_at)}`}
              title={itemName}
              onClick={() => onOpen(row)}
            >
              <bdi className="min-w-0 truncate">{itemName}</bdi>
            </Button>
          </span>
        )
      },
    },
    date: {
      id: "date",
      hideable: true,
      header: "Date (Qatar time)",
      hideOnMobile: true,
      cell: (row) => (
        <span className="tabular-nums" dir="ltr">
          {formatQatar(row.occurred_at)}
        </span>
      ),
    },
    type: {
      id: "type",
      header: "Type",
      cell: (row) => (
        <StatusDot tone={movementDirection(row) === "in" ? "success" : "muted"}>
          {movementLabel(row)}
        </StatusDot>
      ),
    },
    code: {
      id: "code",
      hideable: true,
      header: "Item code",
      hideOnMobile: true,
      cell: (row) => (
        <TextCell
          value={`${row.sku}${row.device_id ? ` · ${deviceLabel(row.device_id)}` : ""}`}
        />
      ),
    },
    location: {
      id: "location",
      hideable: true,
      header: "Location",
      hideOnMobile: true,
      cell: (row) => <TextCell value={movementLocation(row)} />,
    },
    quantity: {
      id: "quantity",
      header: "Quantity",
      numeric: true,
      width: "compact",
      cell: (row) => <bdi dir="ltr">{movementQuantity(row)}</bdi>,
    },
    value: {
      id: "value",
      hideable: true,
      header: "Value",
      numeric: true,
      width: "money",
      hideOnMobile: true,
      cell: (row) => <MoneyText value={row.value_amount} />,
    },
    source: {
      id: "source",
      hideable: true,
      header: "Source",
      hideOnMobile: true,
      cell: (row) =>
        row.document_id ? (
          <Link
            to="/documents/$documentId"
            params={{ documentId: row.document_id }}
            className={cn(
              buttonVariants({ variant: "link", size: "text-link" }),
              "whitespace-nowrap"
            )}
          >
            {row.document_number ?? "Document"}
          </Link>
        ) : (
          <TextCell value={movementSource(row)} />
        ),
    },
  }
}
