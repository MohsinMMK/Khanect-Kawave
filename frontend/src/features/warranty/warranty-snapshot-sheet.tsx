import { useMemo, useState, type ReactNode } from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Invoice01Icon,
  MoreHorizontalIcon,
  Note01Icon,
  Shield01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageTabs } from "@/components/record-page"
import { RecordSections } from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIsMobile } from "@/hooks/use-mobile"
import { isNotFound } from "@/lib/http"
import type { WarrantySnapshotPageRecord } from "@/lib/types"

import {
  DEFAULT_DEVICE_WARRANTY_VIEWS,
  DEVICE_WARRANTY_VIEWS_STORAGE_KEY,
  deviceWarrantyColumns,
  type DeviceRow,
} from "./warranty-database"
import { SNAPSHOT_ACTIONS_STORAGE_KEY } from "./warranty-register-views"
import { CoverageSection, DeviceSection, WarrantyTile } from "./warranty-shared"
import { primaryDeviceLabel } from "./warranty-shared-model"

type SnapshotAction = "claim" | "sale" | "device"

const SNAPSHOT_ACTIONS: readonly RecordActionDefinition<SnapshotAction>[] = [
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
 * A device warranty over the register in the shared database peek
 * (DESIGN.md "Database views"): the warranty saved at sale and the device
 * it covers. It never changes here; an active warranty can take a new
 * claim note. With `presentation="page"` (the viewer chose Full page) it
 * fills the page in place of the register: its page on the left, its
 * coverage and device on the right.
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
  ids,
  onSwitch,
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
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (warrantyId: string) => void
}) {
  const page = presentation === "page"
  const exit = useDatabasePeekExit(Boolean(warrantyId) && !page)
  // A closing peek keeps what it showed until it has slid away.
  const [held, setHeld] = useState(record)
  if (record && record !== held) setHeld(record)
  const view = record ?? (warrantyId ? undefined : held)
  const shownId = warrantyId ?? held?.snapshot.id

  // A warranty the shop does not have cannot appear by trying again.
  const loading = isNotFound(lookup.error) ? (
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
        headerActions={
          view ? (
            <SnapshotActionsMenu
              place="page"
              record={view}
              onRecordClaim={onRecordClaim}
              layout="page"
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : undefined
        }
        aside={
          view ? (
            <SnapshotSections
              key={view.snapshot.id}
              record={view}
              layout="page"
            />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {view ? (
            <>
              {/* The page title names the device; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{primaryDeviceLabel(view.device)}</bdi>
              </h1>
              <SnapshotPeekPage
                key={view.snapshot.id}
                record={view}
                onRecordClaim={onRecordClaim}
                chipRows
              />
            </>
          ) : (
            loading
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !shownId) return null
  return (
    <DatabasePeek
      label={`${view ? primaryDeviceLabel(view.device) : "Device warranty"}, device warranty page`}
      noun="device warranty"
      ids={ids}
      currentId={shownId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        view ? (
          <SnapshotActionsMenu
            place="peek"
            record={view}
            onRecordClaim={onRecordClaim}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
    >
      {view ? (
        <SnapshotPeekPage
          key={view.snapshot.id}
          record={view}
          onRecordClaim={onRecordClaim}
          sections={<SnapshotSections record={view} layout="sheet" />}
        />
      ) : (
        loading
      )}
    </DatabasePeek>
  )
}

/**
 * The device warranty's page: its icon and device, the one-tap actions,
 * the register's columns as properties, then the sections. The side peek
 * shows it whole; the full page shows the sections beside it.
 */
function SnapshotPeekPage({
  record,
  onRecordClaim,
  sections,
  chipRows = false,
}: {
  record: WarrantySnapshotPageRecord
  onRecordClaim: (record: WarrantySnapshotPageRecord) => void
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
  /** Two rows of chips (the full page's left column). */
  chipRows?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        {/* The device is saved with the sale, so the name only shows. */}
        <DatabasePageTitle
          leading={<WarrantyTile size="hero" />}
          value={primaryDeviceLabel(record.device)}
          label="Device"
        />
        <div className="ps-6">
          <SnapshotActionChips
            record={record}
            onRecordClaim={onRecordClaim}
            rows={chipRows}
          />
        </div>
        <SnapshotProperties record={record} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Device warranties register's columns as the page's properties, in
 * the open view's order and names. Every value only shows.
 */
function SnapshotProperties({
  record,
}: {
  record: WarrantySnapshotPageRecord
}) {
  const views = useDatabaseViews(
    DEVICE_WARRANTY_VIEWS_STORAGE_KEY,
    DEFAULT_DEVICE_WARRANTY_VIEWS,
    "status"
  )
  const columns = useMemo(() => deviceWarrantyColumns(), [])
  const row: DeviceRow = { ...record, id: record.snapshot.id }
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Device warranty properties"
      idPrefix={`device-warranty-${row.id}`}
    />
  )
}

/** The one-tap actions: a new claim note, the sale, the device. */
function SnapshotActionChips({
  record,
  onRecordClaim,
  rows,
}: {
  record: WarrantySnapshotPageRecord
  onRecordClaim: (record: WarrantySnapshotPageRecord) => void
  rows: boolean
}) {
  const { snapshot, device } = record
  return (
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
                onClick={() => onRecordClaim(record)}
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
  )
}

/**
 * The ⋯ menu of a device warranty's page, the same in the side peek and on
 * the full page: how it opens (Drawer or Full page), a new claim note on
 * an active warranty, its sale and its device. On the full page it sits in
 * the header beside Drawer or Full page, which phones fold into this menu.
 */
function SnapshotActionsMenu({
  record,
  onRecordClaim,
  layout,
  showLayout,
  onLayoutChange,
  place,
}: {
  record: WarrantySnapshotPageRecord
  onRecordClaim: (record: WarrantySnapshotPageRecord) => void
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
}) {
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const { snapshot, device } = record
  const menuLabel = `More for ${primaryDeviceLabel(device)}`
  const links = Boolean(snapshot.sale_document_id || device)
  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={menuLabel} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={menuLabel}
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
              {snapshot.status === "active" || links ? (
                <DropdownMenuSeparator />
              ) : null}
            </>
          ) : null}
          {snapshot.status === "active" ? (
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => onRecordClaim(record)}>
                <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
                New claim note
              </DropdownMenuItem>
            </DropdownMenuGroup>
          ) : null}
          {snapshot.status === "active" && links ? (
            <DropdownMenuSeparator />
          ) : null}
          {links ? (
            <DropdownMenuGroup>
              {snapshot.sale_document_id ? (
                <DropdownMenuItem
                  render={
                    <Link
                      to="/documents/$documentId"
                      params={{ documentId: snapshot.sale_document_id }}
                    />
                  }
                >
                  <HugeiconsIcon icon={Invoice01Icon} aria-hidden="true" />
                  Open sale
                </DropdownMenuItem>
              ) : null}
              {device ? (
                <DropdownMenuItem
                  render={
                    <Link
                      to="/devices/$deviceId"
                      params={{ deviceId: device.id }}
                    />
                  }
                >
                  <HugeiconsIcon icon={SmartPhone01Icon} aria-hidden="true" />
                  Open device
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** The device warranty's tabs: the saved coverage and the device. */
function SnapshotSections({
  record,
  layout,
}: {
  record: WarrantySnapshotPageRecord
  layout: "sheet" | "page"
}) {
  const [section, setSection] = useState("coverage")
  const spacing = layout === "page" ? "mt-0" : "mt-2"
  const list = (
    <TabsList variant="scroll" aria-label="Device warranty sections">
      <TabsTrigger value="coverage">
        <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
        Coverage
      </TabsTrigger>
      <TabsTrigger value="device">
        <HugeiconsIcon icon={SmartPhone01Icon} aria-hidden="true" />
        Device
      </TabsTrigger>
    </TabsList>
  )
  return (
    <Tabs value={section} onValueChange={setSection} className="min-w-0">
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent value="coverage" className={spacing}>
          <RecordSections>
            <CoverageSection snapshot={record.snapshot} />
          </RecordSections>
        </TabsContent>
        <TabsContent value="device" className={spacing}>
          <RecordSections>
            <DeviceSection device={record.device} />
          </RecordSections>
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}
