import { useState } from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  Invoice01Icon,
  Note01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import { RecordSections } from "@/components/record-profile"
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
import { Button } from "@/components/ui/button"
import type { WarrantySnapshotPageRecord } from "@/lib/types"

import { SNAPSHOT_ACTIONS_STORAGE_KEY } from "./warranty-register-views"
import { CoverageSection, DeviceSection, WarrantyTile } from "./warranty-shared"
import {
  primaryDeviceLabel,
  warrantyStatusLabel,
} from "./warranty-shared-model"
import { isWarrantyNotFound } from "./warranty-snapshot-lookup"

type SnapshotAction = "claim" | "sale" | "device"

const SNAPSHOT_ACTIONS: readonly RegisterViewDefinition<SnapshotAction>[] = [
  {
    value: "claim",
    label: "Claim note",
    description: "Record a claim note on this warranty",
    icon: Note01Icon,
  },
  {
    value: "sale",
    label: "Sale",
    description: "Open the sale the warranty came from",
    icon: Invoice01Icon,
  },
  {
    value: "device",
    label: "Device",
    description: "Open the device",
    icon: SmartPhone01Icon,
  },
]

const DEFAULT_SNAPSHOT_ACTIONS: readonly SnapshotAction[] = [
  "claim",
  "sale",
  "device",
]

/**
 * A device warranty over the register: the warranty saved at sale and the
 * device it covers. It is read-only; an active warranty can take a new
 * claim note. With `presentation="page"` (the viewer chose Full page) it
 * fills the page in place of the register, laid out like the customer's:
 * chips and the saved coverage on the left, the device on the right.
 */
export function WarrantySnapshotSheet({
  warrantyId,
  record,
  lookup,
  onClose,
  onRecordClaim,
  sheetLayout,
  presentation = "drawer",
  onBack,
}: {
  /** The open device warranty (the URL's `warranty`). */
  warrantyId: string | undefined
  /** The register row, or the looked-up warranty: shows at once. */
  record: WarrantySnapshotPageRecord | undefined
  /** The lookup for a warranty outside the loaded rows. */
  lookup: UseQueryResult<WarrantySnapshotPageRecord>
  onClose: () => void
  onRecordClaim: (record: WarrantySnapshotPageRecord) => void
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the warranty when left out. */
  onBack?: () => void
}) {
  const open = Boolean(warrantyId)
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(record)
  if (record && record !== shown) setShown(record)
  const view = record ?? (open ? undefined : shown)
  const snapshot = view?.snapshot
  const device = view?.device ?? null
  const page = presentation === "page"
  const title = view ? primaryDeviceLabel(device) : "Device warranty"
  const description = snapshot
    ? `${warrantyStatusLabel(snapshot.status)} warranty`
    : undefined

  const chips = (rows: boolean) =>
    view && snapshot ? (
      <RecordActionChips
        label="Device warranty actions"
        actions={SNAPSHOT_ACTIONS}
        defaults={DEFAULT_SNAPSHOT_ACTIONS}
        storageKey={SNAPSHOT_ACTIONS_STORAGE_KEY}
        words={ACTION_PICKER_WORDS}
        rows={rows}
        chip={(action) => {
          switch (action) {
            case "claim":
              return snapshot.status === "active" ? (
                <Button
                  type="button"
                  variant="view-chip"
                  size="view-chip"
                  aria-label="New claim note"
                  onClick={() => onRecordClaim(view)}
                >
                  <ActionChipLabel icon={Note01Icon} label="Claim note" />
                </Button>
              ) : null
            case "sale":
              return snapshot.sale_document_id ? (
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: snapshot.sale_document_id }}
                  aria-label="View sale"
                  className={ACTION_CHIP_CLASS}
                >
                  <ActionChipLabel icon={Invoice01Icon} label="Sale" />
                </Link>
              ) : null
            case "device":
              return device ? (
                <Link
                  to="/devices/$deviceId"
                  params={{ deviceId: device.id }}
                  aria-label="View device"
                  className={ACTION_CHIP_CLASS}
                >
                  <ActionChipLabel icon={SmartPhone01Icon} label="Device" />
                </Link>
              ) : null
          }
        }}
      />
    ) : undefined

  const headerActions =
    view && sheetLayout.showMenu ? (
      <SheetLayoutMenu
        layout={page ? "page" : "drawer"}
        onLayoutChange={sheetLayout.setLayout}
      />
    ) : null

  // A warranty the shop does not have cannot appear by trying again.
  const loading = isWarrantyNotFound(lookup.error) ? (
    <ErrorAlert
      error={lookup.error}
      title="Device warranty not found"
      recovery="This device warranty could not be found. Search for its device in Device warranties."
    />
  ) : (
    <QueryGate
      isPending={lookup.isPending}
      error={lookup.error}
      onRetry={() => void lookup.refetch()}
      isRetrying={lookup.isFetching}
      errorTitle="Could not load device warranty"
      recovery="This device warranty could not be loaded. Check the connection and try again."
    >
      {null}
    </QueryGate>
  )

  if (page)
    return (
      <RecordPage
        label="Device warranty"
        onBack={onBack ?? onClose}
        headerActions={headerActions ?? undefined}
        aside={
          view ? (
            <RecordPageSection icon={SmartPhone01Icon} label="Device">
              <RecordSections>
                <DeviceSection device={device} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        {view && snapshot ? (
          <>
            <RecordPageIdentity
              leading={<WarrantyTile size="hero" />}
              title={title}
              description={description}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>
              <RecordSections>
                <CoverageSection snapshot={snapshot} />
              </RecordSections>
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{loading}</div>
        )}
      </RecordPage>
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={() => setShown(undefined)}
      title={title}
      description={description}
      headerLayout="record"
      titleLeading={<WarrantyTile size="sm" />}
      headerRow={chips(false)}
      headerActions={headerActions}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {snapshot ? (
        <RecordSections>
          <CoverageSection snapshot={snapshot} />
          <DeviceSection device={device} />
        </RecordSections>
      ) : (
        loading
      )}
    </FormSheet>
  )
}
