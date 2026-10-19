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
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { AdjustmentSummary } from "@/lib/types"

/**
 * The Stock corrections register's record sheet. A saved
 * correction has no detail endpoint, so the sheet shows the register row
 * (reason, location, lines, value, note) and opens its saved document.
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

/**
 * One saved stock correction over the register (`adjustment=<id>`): reason
 * in the header, Document as its one action, and the saved facts. A saved
 * correction never changes, so nothing here edits.
 */
export function AdjustmentSheet({
  row,
  reasonName,
  locationName,
  onClose,
}: {
  row: AdjustmentSummary | undefined
  reasonName: (code: string) => string
  locationName: (id: string) => string
  onClose: () => void
}) {
  const open = Boolean(row)
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(row)
  if (row && row !== shown) setShown(row)
  const view = row ?? shown
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={view ? reasonName(view.reason_code) : "Stock correction"}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={Settings02Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description="Stock correction"
      headerRow={
        view?.document_id ? (
          <RecordActionChips
            label="Stock correction actions"
            actions={ADJUSTMENT_ACTIONS}
            defaults={DEFAULT_ADJUSTMENT_ACTIONS}
            storageKey={ACTIONS_STORAGE_KEY}
            words={ACTION_PICKER_WORDS}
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
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {view ? (
        <RecordSections>
          <RecordSection title="Details">
            <RecordRow icon={Settings02Icon} label="Reason">
              {reasonName(view.reason_code)}
            </RecordRow>
            <RecordRow icon={Location01Icon} label="Location">
              {locationName(view.location_id)}
            </RecordRow>
            <RecordRow icon={ListViewIcon} label="Lines">
              {`${view.line_count} ${view.line_count === 1 ? "line" : "lines"}`}
            </RecordRow>
            <RecordRow icon={Money03Icon} label="Value">
              <MoneyText value={view.value_total} />
            </RecordRow>
            <RecordRow icon={Note01Icon} label="Note">
              {view.note.trim() ? view.note : <NotAdded />}
            </RecordRow>
          </RecordSection>
        </RecordSections>
      ) : null}
    </FormSheet>
  )
}
