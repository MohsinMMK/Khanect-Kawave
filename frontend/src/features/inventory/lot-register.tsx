import { useMemo, useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Location01Icon,
  MoreHorizontalIcon,
  PackageAddIcon,
  Settings01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseStatusChip } from "@/components/database/database-cells"
import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import type { DatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageSection } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import type {
  SheetLayout,
  SheetLayoutChoice,
} from "@/components/record-sheet-model"
import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
} from "@/components/record-sheet-parts"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton, DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useIsMobile } from "@/hooks/use-mobile"
import { addQuantity, displayQuantity } from "@/lib/money"
import type { LotRegisterRow } from "@/lib/types"

import { lotColumns } from "./lot-database"
import { lotPlaceName } from "./lot-register-model"
import { UnbatchedStock } from "./lot-unbatched-stock"

export const LOT_LAYOUT_STORAGE_KEY = "kawave.lots.sheet-layout"

/**
 * One batch over the register (`batch=<id>`): the shared database peek
 * (DESIGN.md "Database views"), with the batch number as its name, the
 * register's columns as properties and how much each location holds, then
 * the item's stock not in any batch. Batches change through stock posting,
 * so nothing here edits; its ⋯ menu opens the item's batch tasks. With
 * `presentation="page"` (the viewer chose Full page) the batch fills the
 * page in place of the register: the page on the left, stock on the
 * right. A linked batch outside the loaded pages opens on `batchId` while
 * `lookup` fetches it, and says so when it fails or the batch no longer
 * exists.
 */
export function LotSheet({
  views,
  row,
  batchId,
  lookup,
  onClose,
  onTask,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  /** The register's views: the page lists the open view's properties. */
  views: DatabaseViews
  row: LotRegisterRow | undefined
  /** The batch in the URL; opens the peek before its row has loaded. */
  batchId?: string
  /** The single-batch lookup for a batch outside the loaded pages. */
  lookup?: { isLoading: boolean; error: unknown; onRetry: () => void }
  onClose: () => void
  /** Batch settings and assigning old stock; left out without `stock_manage`. */
  onTask?: (kind: "settings" | "assign", variantId: string) => void
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the batch when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (batchId: string) => void
}) {
  // A closing peek keeps what it showed until it has slid away.
  const [shown, setShown] = useState(row)
  if (row && row !== shown) setShown(row)
  const view = row ?? shown
  const page = presentation === "page"
  const exit = useDatabasePeekExit(Boolean(batchId) && !page)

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
  const actions = view ? (
    <LotActionsMenu
      place={page ? "page" : "peek"}
      row={view}
      layout={page ? "page" : sheetLayout.layout}
      showLayout={sheetLayout.showMenu}
      onLayoutChange={sheetLayout.setLayout}
      onTask={onTask}
    />
  ) : undefined

  if (page)
    return (
      <RecordPage
        label="Batch"
        onBack={onBack ?? onClose}
        headerActions={actions}
        aside={
          view ? (
            <RecordPageSection icon={Location01Icon} label="Stock">
              <RecordSections>
                <LotStock row={view} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        <DatabasePageBody>
          {view ? (
            <>
              {/* The page title names the batch; the heading is for screen
                  readers. */}
              <h1 className="sr-only">
                <bdi>{view.supplier_lot_code}</bdi>
              </h1>
              <LotPage views={views} key={view.id} row={view} />
            </>
          ) : (
            missing
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !batchId) return null
  return (
    <DatabasePeek
      label={`${view?.supplier_lot_code ?? "Batch"}, batch page`}
      noun="batch"
      ids={ids}
      currentId={batchId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={actions}
    >
      {view ? (
        <LotPage
          views={views}
          key={view.id}
          row={view}
          sections={<LotStock row={view} />}
        />
      ) : (
        missing
      )}
    </DatabasePeek>
  )
}

/**
 * The batch's page, like a Notion database page: its tile and number (read
 * only: the supplier set it), the register's columns as properties, then
 * the stock. The peek shows it whole; the full page shows the stock beside
 * the page.
 */
function LotPage({
  views,
  row,
  sections,
}: {
  /** The register's views: the page lists the open view's properties. */
  views: DatabaseViews
  row: LotRegisterRow
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={Tag01Icon} aria-hidden="true" />
            </IconTile>
          }
          value={row.supplier_lot_code}
          label="Batch number"
        />
        <LotProperties views={views} row={row} />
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
function LotProperties({
  row,
  views,
}: {
  row: LotRegisterRow
  views: DatabaseViews
}) {
  const columns = useMemo(() => lotColumns(), [])
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Batch properties"
      idPrefix={`lot-${row.id}`}
    />
  )
}

/** Stock per location, and the item's stock not in any batch. */
function LotStock({ row }: { row: LotRegisterRow }) {
  // Every location, whatever the register's location filter, so the total
  // always matches the list below it.
  const total = row.locations.reduce(
    (sum, place) => addQuantity(sum, place.quantity),
    "0"
  )
  return (
    <>
      <RecordSection title="Stock by location">
        {row.locations.length === 0 ? (
          <RecordRow label="Locations">
            <NotAdded>No stock left</NotAdded>
          </RecordRow>
        ) : (
          <>
            {row.locations.map((place) => (
              <RecordRow key={place.location_id} label={lotPlaceName(place)}>
                <span className="flex min-w-0 flex-wrap items-center gap-3">
                  <bdi dir="ltr">{displayQuantity(place.quantity)}</bdi>
                  {place.in_transit ? (
                    <DatabaseStatusChip tone="primary">
                      On its way
                    </DatabaseStatusChip>
                  ) : null}
                </span>
              </RecordRow>
            ))}
            <RecordRow label="Total">
              <bdi dir="ltr">{displayQuantity(total)}</bdi>
            </RecordRow>
          </>
        )}
      </RecordSection>
      <UnbatchedStock variantId={row.variant_id} />
    </>
  )
}

/**
 * The ⋯ menu of a batch's page, the same in the side peek and on the full
 * page: how the batch opens (Drawer or Full page), then the item's batch
 * tasks for those who may change stock records.
 */
function LotActionsMenu({
  row,
  place,
  layout,
  showLayout,
  onLayoutChange,
  onTask,
}: {
  row: LotRegisterRow
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  onTask?: (kind: "settings" | "assign", variantId: string) => void
}) {
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const label = `More for batch ${row.supplier_lot_code}`
  const layoutButton =
    place === "page" && showLayout && !isMobile ? (
      <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
    ) : null
  if (!layoutInMenu && !onTask) return layoutButton
  return (
    <>
      {layoutButton}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={label} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={label}
              />
            )
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              {onTask ? <DropdownMenuSeparator /> : null}
            </>
          ) : null}
          {onTask ? (
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => onTask("assign", row.variant_id)}
              >
                <HugeiconsIcon icon={PackageAddIcon} aria-hidden="true" />
                Assign old stock
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onTask("settings", row.variant_id)}
              >
                <HugeiconsIcon icon={Settings01Icon} aria-hidden="true" />
                Batch settings
              </DropdownMenuItem>
            </DropdownMenuGroup>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
