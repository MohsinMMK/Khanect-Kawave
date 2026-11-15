import { useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  File01Icon,
  PackageReceive01Icon,
} from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

import { CopyableId } from "@/components/copyable-id"
import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { RecordPage, RecordPageSection } from "@/components/record-page"
import {
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import type { SheetLayoutChoice } from "@/components/record-sheet-model"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { buttonVariants } from "@/components/ui/button"
import { DatabasePageBody } from "@/components/ui/database"
import type { StockMovement } from "@/lib/types"
import { cn } from "@/lib/utils"

import { InventoryLayoutMenu } from "./inventory-layout-menu"
import {
  DEFAULT_MOVEMENT_VIEWS,
  MOVEMENT_VIEWS_STORAGE_KEY,
  movementColumns,
} from "./stock-movement-database"
import { movementLabel } from "./stock-movement-display"
import { movementItemName, movementSource } from "./stock-movement-model"

export const STOCK_MOVEMENT_LAYOUT_STORAGE_KEY =
  "kawave.stock-movements.sheet-layout"

/**
 * One stock history entry over the register: the shared database peek
 * (DESIGN.md "Database views") with the item as its name, the register's
 * columns as properties (what changed, where, by how much and at what
 * value), then the record it came from. Stock history is posted fact, so
 * nothing here edits. With `presentation="page"` (the viewer chose Full
 * page) the entry fills the page in place of the register: the page on the
 * left, the cost and source on the right. An entry has no address of its
 * own, so Back simply closes it.
 */
export function StockMovementSheet({
  movement,
  onClose,
  deviceLabel,
  sheetLayout,
  presentation = "drawer",
  ids,
  onSwitch,
}: {
  movement: StockMovement | undefined
  onClose: () => void
  /** Names a device by IMEI or serial number, never its record id. */
  deviceLabel: (deviceId: string) => string
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (movementId: string) => void
}) {
  // A closing peek keeps what it showed until it has slid away.
  const [shown, setShown] = useState(movement)
  if (movement && movement !== shown) setShown(movement)
  const view = movement ?? shown
  const page = presentation === "page"
  const exit = useDatabasePeekExit(Boolean(movement) && !page)
  const actions = view ? (
    <InventoryLayoutMenu
      label={`More for ${movementItemName(view)}`}
      place={page ? "page" : "peek"}
      layout={page ? "page" : sheetLayout.layout}
      showLayout={sheetLayout.showMenu}
      onLayoutChange={sheetLayout.setLayout}
    />
  ) : undefined

  if (page)
    return (
      <RecordPage
        label="Stock history"
        onBack={onClose}
        headerActions={actions}
        aside={
          view ? (
            <RecordPageSection icon={File01Icon} label="Source">
              <RecordSections>
                <MovementExtras movement={view} deviceLabel={deviceLabel} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        <DatabasePageBody>
          {view ? (
            <>
              {/* The page title names the entry; the heading is for screen
                  readers. */}
              <h1 className="sr-only">{movementItemName(view)}</h1>
              <MovementPage
                key={view.id}
                movement={view}
                deviceLabel={deviceLabel}
              />
            </>
          ) : null}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !view) return null
  return (
    <DatabasePeek
      label={`${movementItemName(view)}, ${movementLabel(view)}, stock history page`}
      noun="stock entry"
      ids={ids}
      currentId={view.id}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={actions}
    >
      <MovementPage
        key={view.id}
        movement={view}
        deviceLabel={deviceLabel}
        sections={<MovementExtras movement={view} deviceLabel={deviceLabel} />}
      />
    </DatabasePeek>
  )
}

/**
 * The entry's page, like a Notion database page: its tile and item (read
 * only: stock history is posted fact), then the register's columns as
 * properties. The peek adds the cost and source below; the full page shows
 * them beside the page.
 */
function MovementPage({
  movement,
  deviceLabel,
  sections,
}: {
  movement: StockMovement
  deviceLabel: (deviceId: string) => string
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={PackageReceive01Icon} aria-hidden="true" />
            </IconTile>
          }
          value={movementItemName(movement)}
          label="Item"
        />
        <MovementProperties movement={movement} deviceLabel={deviceLabel} />
      </div>
      {sections ? <RecordSections>{sections}</RecordSections> : null}
    </div>
  )
}

/**
 * The register's columns as the page's properties, in the open view's
 * order and names: hiding, renaming or moving one here changes the table
 * too. Every value only shows.
 */
function MovementProperties({
  movement,
  deviceLabel,
}: {
  movement: StockMovement
  deviceLabel: (deviceId: string) => string
}) {
  const views = useDatabaseViews(
    MOVEMENT_VIEWS_STORAGE_KEY,
    DEFAULT_MOVEMENT_VIEWS,
    "kind"
  )
  return (
    <DatabaseProperties
      row={movement}
      columns={movementColumns({ deviceLabel })}
      views={views}
      label="Stock history properties"
      idPrefix={`movement-${movement.id}`}
    />
  )
}

/** What the properties leave out: the device, the unit cost, then the source. */
function MovementExtras({
  movement: view,
  deviceLabel,
}: {
  movement: StockMovement
  deviceLabel: (deviceId: string) => string
}) {
  return (
    <>
      <RecordSection title="Details">
        {view.device_id ? (
          <RecordRow label="Device">
            <bdi dir="ltr">{deviceLabel(view.device_id)}</bdi>
          </RecordRow>
        ) : null}
        <RecordRow label="Unit cost">
          <MoneyText value={view.unit_cost} />
        </RecordRow>
      </RecordSection>
      <MovementSource movement={view} />
    </>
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
