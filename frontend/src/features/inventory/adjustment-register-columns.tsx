import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { File01Icon, Settings02Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { numberCell } from "@/lib/export-table"
import { NotAdded } from "@/components/record-profile"
import type { RecordsTableColumn } from "@/components/records-table"
import { RecordLinkCell, TextCell } from "@/components/register-cells"
import { buttonVariants } from "@/components/ui/button"
import type { AdjustmentSummary } from "@/lib/types"
import type { AdjustmentColumn } from "./adjustment-register-model"
import { stockReasonName } from "./stock-reasons"

function documentLink(id: string) {
  return id ? (
    <Link
      to="/documents/$documentId"
      params={{ documentId: id }}
      aria-label="View stock correction"
      className={buttonVariants({ variant: "ghost", size: "icon" })}
      onClick={(event) => event.stopPropagation()}
    >
      <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
    </Link>
  ) : (
    <NotAdded>Unavailable</NotAdded>
  )
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
export function adjustmentColumns({
  locationName,
  onOpen,
}: {
  locationName: (id: string) => string
  onOpen: (row: AdjustmentSummary) => void
}): Record<AdjustmentColumn, RecordsTableColumn<AdjustmentSummary>> {
  return {
    reason: {
      id: "reason",
      header: "Reason",
      sortKey: "reason",
      cell: (row) => {
        const name = stockReasonName(row.reason_code)
        return (
          <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
            <IconTile size="sm">
              <HugeiconsIcon icon={Settings02Icon} aria-hidden="true" />
            </IconTile>
            <RecordLinkCell
              label={name}
              accessibleLabel={`Show ${name} stock correction`}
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
      cell: (row) => locationName(row.location_id),
    },
    lines: {
      id: "lines",
      header: "Lines",
      numeric: true,
      width: "compact",
      sortKey: "lines",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => `${row.line_count}`,
    },
    value: {
      id: "value",
      header: "Value",
      numeric: true,
      width: "money",
      sortKey: "value",
      hideable: true,
      cell: (row) => <MoneyText value={row.value_total} />,
      exportValue: (row) => numberCell(row.value_total),
    },
    note: {
      id: "note",
      header: "Note",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.note} />,
    },
    document: {
      id: "document",
      header: "Document",
      width: "compact",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => documentLink(row.document_id),
    },
  }
}
