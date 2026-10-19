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
import { QueryGate } from "@/components/query-state"
import { IconTile } from "@/components/icon-tile"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import type { SheetLayoutChoice } from "@/components/record-sheet-model"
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

export const LOT_LAYOUT_STORAGE_KEY = "kawave.lots.sheet-layout"

/**
 * One batch over the register (`batch=<id>`): batch number in the header,
 * its item, expiry, status and supplier, how much each location holds, and
 * the item's stock not in any batch. Batches change through stock posting;
 * More opens the item's batch tasks. With `presentation="page"` (the viewer
 * chose Full page) the batch fills the page in place of the register:
 * details on the left, stock on the right. A linked batch outside the
 * loaded pages opens on `batchId` while `lookup` fetches it, and says so when
 * it fails or the batch no longer exists.
 */
export function LotSheet({
  row,
  batchId,
  lookup,
  onClose,
  onTask,
  sheetLayout,
  presentation = "drawer",
  onBack,
}: {
  row: LotRegisterRow | undefined
  /** The batch in the URL; opens the sheet before its row has loaded. */
  batchId?: string
  /** The single-batch lookup for a batch outside the loaded pages. */
  lookup?: { isLoading: boolean; error: unknown; onRetry: () => void }
  onClose: () => void
  onTask: (kind: "settings" | "assign", variantId: string) => void
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the batch when left out. */
  onBack?: () => void
}) {
  const open = Boolean(row ?? batchId)
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(row)
  if (row && row !== shown) setShown(row)
  const view = row ?? shown
  const status = view ? lotStatus(view.status) : undefined
  const page = presentation === "page"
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
    <>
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
    </>
  ) : null
  // Shown in place of the batch while it loads, fails or is missing.
  const missing = (
    <QueryGate
      isPending={lookup?.isLoading ?? false}
      error={lookup?.error}
      onRetry={lookup?.onRetry}
      recovery="This batch could not be loaded. Check the connection and try again."
    >
      <p role="alert" className="text-sm text-foreground/70">
        This batch could not be found. It may have been removed.
      </p>
    </QueryGate>
  )
  const headerActions = (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      {view ? (
        <SheetMoreMenu label="More batch actions">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => onTask("assign", view.variant_id)}>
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
  )

  if (page)
    return (
      <RecordPage
        label="Batch"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          view ? (
            <RecordPageSection icon={Location01Icon} label="Stock">
              <RecordSections>{stock}</RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        {view ? (
          <>
            <RecordPageIdentity
              leading={
                <IconTile size="hero">
                  <HugeiconsIcon icon={Tag01Icon} aria-hidden="true" />
                </IconTile>
              }
              title={<bdi>{view.supplier_lot_code}</bdi>}
              description={lotItemName(view)}
            />
            <RecordPageDetails>
              <RecordSections>{details}</RecordSections>
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
      </RecordPage>
    )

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
      headerActions={headerActions}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {view ? (
        <RecordSections>
          {details}
          {stock}
        </RecordSections>
      ) : (
        missing
      )}
    </FormSheet>
  )
}
