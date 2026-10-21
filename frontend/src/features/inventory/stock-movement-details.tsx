import { useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  File01Icon,
  PackageReceive01Icon,
} from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

import { CopyableId } from "@/components/copyable-id"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import {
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
import { SheetLayoutMenu } from "@/components/record-sheet-parts"
import type { SheetLayoutChoice } from "@/components/record-sheet-model"
import { StatusDot } from "@/components/register-cells"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { buttonVariants } from "@/components/ui/button"
import type { StockMovement } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  movementDirection,
  movementLabel,
  movementLocation,
  movementQuantity,
} from "./stock-movement-display"
import { formatQatar } from "@/lib/qatar"
import { movementItemName, movementSource } from "./stock-movement-model"

export const STOCK_MOVEMENT_LAYOUT_STORAGE_KEY =
  "kawave.stock-movements.sheet-layout"

/**
 * One stock history entry over the register: what changed, where, by how
 * much and at what value, then the record it came from. Stock history is
 * posted fact, so nothing here edits. With `presentation="page"` (the viewer
 * chose Full page) the entry fills the page in place of the register: the
 * details on the left, the source on the right. An entry has no address of
 * its own, so Back simply closes it.
 */
export function StockMovementSheet({
  movement,
  onClose,
  deviceLabel,
  sheetLayout,
  presentation = "drawer",
}: {
  movement: StockMovement | undefined
  onClose: () => void
  /** Names a device by IMEI or serial number, never its record id. */
  deviceLabel: (deviceId: string) => string
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
}) {
  const open = Boolean(movement)
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(movement)
  if (movement && movement !== shown) setShown(movement)
  const view = movement ?? shown
  const page = presentation === "page"
  const title = view ? movementItemName(view) : "Stock history"
  const headerActions =
    view && sheetLayout.showMenu ? (
      <SheetLayoutMenu
        layout={page ? "page" : "drawer"}
        onLayoutChange={sheetLayout.setLayout}
      />
    ) : undefined

  if (page)
    return (
      <RecordPage
        label="Stock history"
        onBack={onClose}
        headerActions={headerActions}
        aside={
          view ? (
            <RecordPageSection icon={File01Icon} label="Source">
              <RecordSections>
                <MovementSource movement={view} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        {view ? (
          <>
            <RecordPageIdentity
              leading={
                <IconTile size="hero">
                  <HugeiconsIcon
                    icon={PackageReceive01Icon}
                    aria-hidden="true"
                  />
                </IconTile>
              }
              title={title}
              description={movementLabel(view)}
            />
            <RecordPageDetails>
              <RecordSections>
                <MovementDetails movement={view} deviceLabel={deviceLabel} />
              </RecordSections>
            </RecordPageDetails>
          </>
        ) : null}
      </RecordPage>
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      headerLayout="record"
      descriptionFit="yield"
      titleLeading={
        <IconTile size="drawer">
          <HugeiconsIcon
            icon={PackageReceive01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={view ? movementLabel(view) : undefined}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions}
      footer={null}
    >
      {view ? (
        <RecordSections>
          <MovementDetails movement={view} deviceLabel={deviceLabel} />
          <MovementSource movement={view} />
        </RecordSections>
      ) : null}
    </FormSheet>
  )
}

function MovementDetails({
  movement: view,
  deviceLabel,
}: {
  movement: StockMovement
  deviceLabel: (deviceId: string) => string
}) {
  return (
    <RecordSection title="Details">
      <RecordRow label="Type">
        <StatusDot
          tone={movementDirection(view) === "in" ? "success" : "muted"}
        >
          {movementLabel(view)}
        </StatusDot>
      </RecordRow>
      <RecordRow label="Date (Qatar time)">
        <span className="tabular-nums" dir="ltr">
          {formatQatar(view.occurred_at)}
        </span>
      </RecordRow>
      <RecordRow label="Item">{movementItemName(view)}</RecordRow>
      <RecordRow label="Item code">
        <bdi dir="ltr">{view.sku}</bdi>
      </RecordRow>
      {view.device_id ? (
        <RecordRow label="Device">
          <bdi dir="ltr">{deviceLabel(view.device_id)}</bdi>
        </RecordRow>
      ) : null}
      <RecordRow label="Location">{movementLocation(view)}</RecordRow>
      <RecordRow label="Quantity">
        <span className="tabular-nums" dir="ltr">
          {movementQuantity(view)}
        </span>
      </RecordRow>
      <RecordRow label="Value">
        <MoneyText value={view.value_amount} />
      </RecordRow>
      <RecordRow label="Unit cost">
        <MoneyText value={view.unit_cost} />
      </RecordRow>
    </RecordSection>
  )
}

/** Where the entry came from, any upgrade note and its accounting entry. */
function MovementSource({ movement: view }: { movement: StockMovement }) {
  return (
    <>
      <RecordSection title="Source">
        <RecordRow label="Record">
          {view.document_id ? (
            <Link
              to="/documents/$documentId"
              params={{ documentId: view.document_id }}
              aria-label={`Open source document ${movementSource(view)}`}
              className={cn(
                buttonVariants({ variant: "link", size: "text-link" }),
                "gap-1"
              )}
            >
              {movementSource(view)}
              <HugeiconsIcon
                icon={ArrowRight01Icon}
                className="rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          ) : (
            movementSource(view)
          )}
        </RecordRow>
        <RecordRow label="By">{view.actor_username || "System"}</RecordRow>
        {view.reason ? (
          <RecordRow label="Reason">{view.reason}</RecordRow>
        ) : null}
      </RecordSection>
      {view.location_provenance === "legacy_current_shop_backfill" ? (
        <Alert variant="warning">
          <AlertDescription>
            Added during an upgrade. The original location was not recorded.
          </AlertDescription>
        </Alert>
      ) : null}
      {view.journal_id ? (
        <CopyableId value={view.journal_id} label="Accounting entry" />
      ) : null}
    </>
  )
}
