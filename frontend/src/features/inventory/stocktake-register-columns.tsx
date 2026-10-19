import { HugeiconsIcon } from "@hugeicons/react"
import { Task01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import type { RecordsTableColumn } from "@/components/records-table"
import { Button } from "@/components/ui/button"
import type { StocktakeSummary } from "@/lib/types"
import { formatOccurredAt } from "./stock-movement-display"
import { StocktakeStatus } from "./stocktake-register"
import { stocktakeName, type StocktakeColumn } from "./stocktake-register-model"
import { sessionLocation } from "./stocktake-state"

/** Every List column by id; the viewer's order and hidden set pick from it. */
export function stocktakeColumns({
  onOpen,
}: {
  onOpen: (row: StocktakeSummary) => void
}): Record<StocktakeColumn, RecordsTableColumn<StocktakeSummary>> {
  return {
    name: {
      id: "name",
      header: "Count",
      sortKey: "name",
      cell: (row) => {
        const name = stocktakeName(row)
        return (
          <span className="flex max-w-56 min-w-0 items-center gap-2 sm:max-w-80 xl:max-w-96">
            <IconTile size="sm">
              <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
            </IconTile>
            <Button
              type="button"
              variant="link"
              size="text-link"
              className="max-w-full min-w-0 shrink whitespace-nowrap"
              aria-label={`Open stock count ${name}`}
              title={name}
              onClick={() => onOpen(row)}
            >
              <bdi className="min-w-0 truncate">{name}</bdi>
            </Button>
          </span>
        )
      },
    },
    location: {
      id: "location",
      header: "Location",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <bdi>{sessionLocation(row)}</bdi>,
    },
    status: {
      id: "status",
      header: "Status",
      hideable: true,
      cell: (row) => <StocktakeStatus session={row} />,
    },
    counted: {
      id: "counted",
      header: "Counted",
      numeric: true,
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <bdi dir="ltr">
          {row.counted_lines.toLocaleString("en")}{" "}
          {row.counted_lines === 1 ? "line" : "lines"}
        </bdi>
      ),
    },
    started: {
      id: "started",
      header: "Count started",
      sortKey: "started",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatOccurredAt(row.snapshot_at),
    },
    updated: {
      id: "updated",
      header: "Updated",
      sortKey: "updated",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatOccurredAt(row.updated_at),
    },
  }
}
