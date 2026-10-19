import { HugeiconsIcon } from "@hugeicons/react"
import { DeliveryReturn01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import type { RecordsTableColumn } from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import type { TransferSummary } from "@/lib/types"
import { formatOccurredAt } from "./stock-movement-display"
import { TransferStatus } from "./transfer-register"
import { transferRoute, type TransferColumn } from "./transfer-register-model"

/** Every List column by id; the viewer's order and hidden set pick from it. */
export function transferColumns({
  locationName,
  onOpen,
  openDisabled,
}: {
  locationName: (id: string) => string
  onOpen: (row: TransferSummary) => void
  /** An unconfirmed posting keeps every other transfer closed. */
  openDisabled: boolean
}): Record<TransferColumn, RecordsTableColumn<TransferSummary>> {
  return {
    route: {
      id: "route",
      header: "From → To",
      sortKey: "route",
      cell: (row) => {
        const from = locationName(row.source_location_id)
        const to = locationName(row.dest_location_id)
        const route = transferRoute(row, locationName)
        return (
          <span className="flex max-w-56 min-w-0 items-center gap-2 sm:max-w-80 xl:max-w-96">
            <IconTile size="sm">
              <HugeiconsIcon icon={DeliveryReturn01Icon} aria-hidden="true" />
            </IconTile>
            <Button
              type="button"
              variant="link"
              size="text-link"
              className="max-w-full min-w-0 shrink whitespace-nowrap"
              aria-label={`Open transfer ${from} to ${to}`}
              title={route}
              disabled={openDisabled}
              onClick={() => onOpen(row)}
            >
              <bdi className="min-w-0 truncate">{route}</bdi>
            </Button>
          </span>
        )
      },
    },
    status: {
      id: "status",
      header: "Status",
      hideable: true,
      cell: (row) => <TransferStatus status={row.status} />,
    },
    note: {
      id: "note",
      header: "Note",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.note} />,
    },
    created: {
      id: "created",
      header: "Created",
      sortKey: "created",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatOccurredAt(row.created_at),
    },
    sent: {
      id: "sent",
      header: "Sent",
      sortKey: "sent",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <TextCell
          value={row.dispatched_at ? formatOccurredAt(row.dispatched_at) : ""}
        />
      ),
    },
  }
}
