import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  File01Icon,
  ListViewIcon,
  Location01Icon,
  Money03Icon,
  Note01Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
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
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { AdjustmentSummary } from "@/lib/types"

/**
 * The Stock corrections register's record sheet. A saved
 * correction has no detail endpoint, so the sheet shows the register row
 * (reason, location, lines, value, note) and opens its saved document. A
 * link to a correction the list does not hold says so.
 */

type AdjustmentAction = "document"

const ADJUSTMENT_ACTIONS: readonly RegisterViewDefinition<AdjustmentAction>[] =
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
 * One saved stock correction over the register (`adjustment=<id>`): reason
 * in the header, Document as its one action, and the saved facts. A saved
 * correction never changes, so nothing here edits. With
 * `presentation="page"` (the viewer chose Full page) it fills the page in
 * place of the register: reason, location and note on the left, the lines
 * and their value on the right.
 */
export function AdjustmentSheet({
  adjustmentId,
  row,
  list,
  reasonName,
  locationName,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
}: {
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
  reasonName: (code: string) => string
  locationName: (id: string) => string
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the correction when left out. */
  onBack?: () => void
}) {
  const open = Boolean(adjustmentId)
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(row)
  if (row && row !== shown) setShown(row)
  // An open correction the list lacks shows the missing state, never the
  // last one shown.
  const view = row ?? (adjustmentId ? undefined : shown)
  const page = presentation === "page"
  const title = view ? reasonName(view.reason_code) : "Stock correction"
  const chips = (rows: boolean) =>
    view?.document_id ? (
      <RecordActionChips
        label="Stock correction actions"
        actions={ADJUSTMENT_ACTIONS}
        defaults={DEFAULT_ADJUSTMENT_ACTIONS}
        storageKey={ACTIONS_STORAGE_KEY}
        words={ACTION_PICKER_WORDS}
        rows={rows}
        chip={() => (
          <Link
            to="/documents/$documentId"
            params={{ documentId: view.document_id }}
            className={ACTION_CHIP_CLASS}
            aria-label="Open saved document"
          >
            <ActionChipLabel icon={File01Icon} label="Document" />
          </Link>
        )}
      />
    ) : undefined
  const headerActions =
    view && sheetLayout.showMenu ? (
      <SheetLayoutMenu
        layout={page ? "page" : "drawer"}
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
        headerActions={headerActions}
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
        {view ? (
          <>
            <RecordPageIdentity
              leading={
                <IconTile size="hero">
                  <HugeiconsIcon icon={Settings02Icon} aria-hidden="true" />
                </IconTile>
              }
              title={title}
              description="Stock correction"
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>
              <RecordSections>
                <AdjustmentDetails
                  row={view}
                  reasonName={reasonName}
                  locationName={locationName}
                />
              </RecordSections>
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
      title={title}
      headerLayout="record"
      descriptionFit="yield"
      titleLeading={
        <IconTile size="drawer">
          <HugeiconsIcon
            icon={Settings02Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description="Stock correction"
      headerRow={chips(false)}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions}
      footer={null}
    >
      {view ? (
        <RecordSections>
          <AdjustmentDetails
            row={view}
            reasonName={reasonName}
            locationName={locationName}
          />
          <AdjustmentLines row={view} />
        </RecordSections>
      ) : (
        missing
      )}
    </FormSheet>
  )
}

function AdjustmentDetails({
  row,
  reasonName,
  locationName,
}: {
  row: AdjustmentSummary
  reasonName: (code: string) => string
  locationName: (id: string) => string
}) {
  return (
    <RecordSection title="Details">
      <RecordRow icon={Settings02Icon} label="Reason">
        {reasonName(row.reason_code)}
      </RecordRow>
      <RecordRow icon={Location01Icon} label="Location">
        {locationName(row.location_id)}
      </RecordRow>
      <RecordRow icon={Note01Icon} label="Note">
        {row.note.trim() ? row.note : <NotAdded />}
      </RecordRow>
    </RecordSection>
  )
}

function AdjustmentLines({ row }: { row: AdjustmentSummary }) {
  return (
    <RecordSection title="Lines">
      <RecordRow icon={ListViewIcon} label="Lines">
        {`${row.line_count} ${row.line_count === 1 ? "line" : "lines"}`}
      </RecordRow>
      <RecordRow icon={Money03Icon} label="Value">
        <MoneyText value={row.value_total} />
      </RecordRow>
    </RecordSection>
  )
}
