import { HugeiconsIcon } from "@hugeicons/react"
import { Task01Icon } from "@hugeicons/core-free-icons"

import { RecordLinkCell } from "@/components/register-cells"
import { IconTile } from "@/components/icon-tile"
import type { RecordsTableColumn } from "@/components/records-table"
import { formatCount } from "@/lib/money"
import type { StocktakeSummary } from "@/lib/types"
import { formatShop } from "@/lib/qatar"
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
            <RecordLinkCell
              label={name}
              accessibleLabel={`Open stock count ${name}`}
              onOpen={() => onOpen(row)}
            />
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
          {formatCount(row.counted_lines)}{" "}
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
      cell: (row) => formatShop(row.snapshot_at),
    },
    updated: {
      id: "updated",
      header: "Updated",
      sortKey: "updated",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatShop(row.updated_at),
    },
  }
}
