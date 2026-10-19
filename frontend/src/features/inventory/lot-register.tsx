import { useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BarCode01Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Location01Icon,
  Package01Icon,
  Tag01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import {
  NotAdded,
  RecordProfileColumns,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { useSheetLayout } from "@/components/record-sheet-model"
import { SheetLayoutMenu, SheetMoreMenu } from "@/components/record-sheet-parts"
import { StatusDot } from "@/components/register-cells"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { addQuantity, displayQuantity } from "@/lib/money"
import type { LotRegisterRow } from "@/lib/types"
import { formatOccurredAt } from "./stock-movement-display"
import { lotItemName, lotPlaceName, lotStatus } from "./lot-register-model"
import { UnbatchedStock } from "./lot-unbatched-stock"

/**
 * One batch over the register (`batch=<id>`): batch number in the header,
 * its item, expiry, status and supplier, how much each location holds, and
 * the item's stock not in any batch. Batches change through stock posting;
 * More opens the item's batch tasks.
 */
export function LotSheet({
  row,
  onClose,
  onTask,
}: {
  row: LotRegisterRow | undefined
  onClose: () => void
  onTask: (kind: "settings" | "assign", variantId: string) => void
}) {
  const open = Boolean(row)
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(row)
  if (row && row !== shown) setShown(row)
  const view = row ?? shown
  const status = view ? lotStatus(view.status) : undefined
  const sheetLayout = useSheetLayout("kawave.lots.sheet-layout")
  // Every location, whatever the register's location filter, so the total
  // always matches the list below it.
  const total = view
    ? view.locations.reduce(
        (sum, place) => addQuantity(sum, place.quantity),
        "0"
      )
    : "0"
  const details =
    view && status ? (
      <RecordSection title="Details">
        <RecordRow icon={Tag01Icon} label="Batch number">
          <bdi>{view.supplier_lot_code}</bdi>
        </RecordRow>
        <RecordRow icon={Package01Icon} label="Item">
          {lotItemName(view)}
        </RecordRow>
        <RecordRow icon={BarCode01Icon} label="Item code">
          {view.sku ? <bdi dir="ltr">{view.sku}</bdi> : <NotAdded />}
        </RecordRow>
        <RecordRow icon={Calendar03Icon} label="Expiry">
          {view.expiry_date ? (
            formatBusinessDate(view.expiry_date)
          ) : (
            <NotAdded>No expiry date</NotAdded>
          )}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          <StatusDot tone={status.tone}>{status.label}</StatusDot>
        </RecordRow>
        <RecordRow icon={UserIcon} label="Supplier">
          {view.supplier_name || <NotAdded />}
        </RecordRow>
        <RecordRow icon={Package01Icon} label="Quantity">
          <bdi dir="ltr">{displayQuantity(total)}</bdi>
        </RecordRow>
        <RecordRow icon={Clock01Icon} label="Received">
          {formatOccurredAt(view.created_at)}
        </RecordRow>
      </RecordSection>
    ) : null
  const stock = view ? (
    <RecordSections>
      <RecordSection title="Stock by location">
        {view.locations.length === 0 ? (
          <RecordRow icon={Location01Icon} label="Locations">
            <NotAdded>No stock left</NotAdded>
          </RecordRow>
        ) : (
          view.locations.map((place) => (
            <RecordRow
              key={place.location_id}
              icon={Location01Icon}
              label={lotPlaceName(place)}
            >
              <span className="flex min-w-0 flex-wrap items-center gap-3">
                <bdi dir="ltr">{displayQuantity(place.quantity)}</bdi>
                {place.in_transit ? (
                  <StatusDot tone="primary">On its way</StatusDot>
                ) : null}
              </span>
            </RecordRow>
          ))
        )}
      </RecordSection>
      <UnbatchedStock variantId={view.variant_id} />
    </RecordSections>
  ) : null
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={view?.supplier_lot_code ?? "Batch"}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={Tag01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={view ? lotItemName(view) : undefined}
      headerActions={
        <>
          {sheetLayout.showMenu ? (
            <SheetLayoutMenu
              layout={sheetLayout.layout}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : null}
          {view ? (
            <SheetMoreMenu label="More batch actions">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onClick={() => onTask("assign", view.variant_id)}
                >
                  Assign old stock
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onTask("settings", view.variant_id)}
                >
                  Batch settings
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </SheetMoreMenu>
          ) : null}
        </>
      }
      size={sheetLayout.fullPage ? "full" : "profile"}
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {sheetLayout.fullPage ? (
        <RecordProfileColumns details={details}>{stock}</RecordProfileColumns>
      ) : (
        <RecordSections>
          {details}
          {stock}
        </RecordSections>
      )}
    </FormSheet>
  )
}
