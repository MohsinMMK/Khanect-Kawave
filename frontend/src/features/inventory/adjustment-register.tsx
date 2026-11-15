import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  File01Icon,
  ListViewIcon,
  Settings02Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import type { DatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageSection } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { DatabasePageBody } from "@/components/ui/database"
import type { AdjustmentSummary } from "@/lib/types"

import { adjustmentColumns } from "./adjustment-database"
import { InventoryLayoutMenu } from "./inventory-layout-menu"
import { stockReasonName } from "./stock-reasons"

/**
 * The Stock corrections register's record page. A saved correction has no
 * detail endpoint, so the page shows the register row (reason, location,
 * lines, value, note) and opens its saved document. A link to a correction
 * the list does not hold says so.
 */

type AdjustmentAction = "document"

const ADJUSTMENT_ACTIONS: readonly RecordActionDefinition<AdjustmentAction>[] =
  [
    {
      value: "document",
      label: "Document",
      description: "Open the saved stock correction document.",
      icon: File01Icon,
    },
  ]
const DEFAULT_ADJUSTMENT_ACTIONS: readonly AdjustmentAction[] = ["document"]
const ACTIONS_STORAGE_KEY = "kawave.adjustments.sheet-actions"
export const ADJUSTMENT_LAYOUT_STORAGE_KEY = "kawave.adjustments.sheet-layout"

/**
 * One saved stock correction over the register (`adjustment=<id>`): the
 * shared database peek (DESIGN.md "Database views") with the reason as its
 * name, the Document chip, the register's columns as properties and the
 * lines. A saved correction never changes, so nothing here edits. With
 * `presentation="page"` (the viewer chose Full page) it fills the page in
 * place of the register: reason, chip and properties on the left, the lines
 * and their value on the right.
 */
export function AdjustmentSheet({
  views,
  adjustmentId,
  row,
  list,
  locationName,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  /** The register's views: the page lists the open view's properties. */
  views: DatabaseViews
  /** The open correction (`adjustment=<id>`). */
  adjustmentId: string | undefined
  /** Its register row, once the list holds it. */
  row: AdjustmentSummary | undefined
  /** The register's list, for loading, retry and the missing state. */
  list: {
    isPending: boolean
    error: unknown
    refetch: () => unknown
  }
  locationName: (id: string) => string
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the correction when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (adjustmentId: string) => void
}) {
  // A closing peek keeps what it showed until it has slid away.
  const [shown, setShown] = useState(row)
  if (row && row !== shown) setShown(row)
  // An open correction the list lacks shows the missing state, never the
  // last one shown.
  const view = row ?? (adjustmentId ? undefined : shown)
  const page = presentation === "page"
  const exit = useDatabasePeekExit(Boolean(adjustmentId) && !page)
  const title = view ? stockReasonName(view.reason_code) : "Stock correction"
  const actions = view ? (
    <InventoryLayoutMenu
      label={`More for ${title}`}
      place={page ? "page" : "peek"}
      layout={page ? "page" : sheetLayout.layout}
      showLayout={sheetLayout.showMenu}
      onLayoutChange={sheetLayout.setLayout}
    />
  ) : undefined

  const missing = (
    <QueryGate
      isPending={list.isPending}
      error={list.error}
      onRetry={() => void list.refetch()}
      recovery="Stock corrections could not be loaded. Check the connection and try again."
    >
      <NotAdded>
        This stock correction is not in your saved corrections.
      </NotAdded>
    </QueryGate>
  )

  if (page)
    return (
      <RecordPage
        label="Stock correction"
        onBack={onBack ?? onClose}
        headerActions={actions}
        aside={
          view ? (
            <RecordPageSection icon={ListViewIcon} label="Lines">
              <RecordSections>
                <AdjustmentLines row={view} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        <DatabasePageBody>
          {view ? (
            <>
              {/* The page title names the correction; the heading is for
                  screen readers. */}
              <h1 className="sr-only">{title}</h1>
              <AdjustmentPage
                views={views}
                key={view.id}
                row={view}
                locationName={locationName}
                chipRows
              />
            </>
          ) : (
            missing
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !adjustmentId) return null
  return (
    <DatabasePeek
      label={`${title}, stock correction page`}
      noun="stock correction"
      ids={ids}
      currentId={adjustmentId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={actions}
    >
      {view ? (
        <AdjustmentPage
          views={views}
          key={view.id}
          row={view}
          locationName={locationName}
        />
      ) : (
        missing
      )}
    </DatabasePeek>
  )
}

/**
 * The correction's page, like a Notion database page: its tile and reason
 * (read only: a saved correction does not change), the Document chip, the
 * register's columns as properties (lines and value among them). The
 * full page lists the lines beside it.
 */
function AdjustmentPage({
  views,
  row,
  locationName,
  chipRows = false,
}: {
  /** The register's views: the page lists the open view's properties. */
  views: DatabaseViews
  row: AdjustmentSummary
  locationName: (id: string) => string
  /** The full page's chips wrap in rows. */
  chipRows?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={Settings02Icon} aria-hidden="true" />
            </IconTile>
          }
          value={stockReasonName(row.reason_code)}
          label="Reason"
        />
        {row.document_id ? (
          <div className="ps-6">
            <RecordActionChips
              label="Stock correction actions"
              actions={ADJUSTMENT_ACTIONS}
              defaults={DEFAULT_ADJUSTMENT_ACTIONS}
              storageKey={ACTIONS_STORAGE_KEY}
              words={ACTION_PICKER_WORDS}
              rows={chipRows}
              chip={() => (
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: row.document_id }}
                  className={ACTION_CHIP_CLASS}
                  aria-label="Open saved document"
                >
                  <ActionChipLabel icon={File01Icon} label="Document" />
                </Link>
              )}
            />
          </div>
        ) : null}
        <AdjustmentProperties
          views={views}
          row={row}
          locationName={locationName}
        />
      </div>
    </div>
  )
}

/**
 * The register's columns as the page's properties, in the open view's
 * order and names: hiding, renaming or moving one here changes the table
 * too. Every value only shows.
 */
function AdjustmentProperties({
  views,
  row,
  locationName,
}: {
  /** The register's views: the page lists the open view's properties. */
  views: DatabaseViews
  row: AdjustmentSummary
  locationName: (id: string) => string
}) {
  return (
    <DatabaseProperties
      row={row}
      columns={adjustmentColumns({ locationName })}
      views={views}
      label="Stock correction properties"
      idPrefix={`adjustment-${row.id}`}
    />
  )
}

function AdjustmentLines({ row }: { row: AdjustmentSummary }) {
  return (
    <RecordSection title="Lines">
      <RecordRow label="Lines">
        {`${row.line_count} ${row.line_count === 1 ? "line" : "lines"}`}
      </RecordRow>
      <RecordRow label="Value">
        <MoneyText value={row.value_total} />
      </RecordRow>
    </RecordSection>
  )
}
