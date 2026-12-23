import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Copy01Icon,
  Invoice01Icon,
  MoreHorizontalIcon,
  Shield01Icon,
  SmartPhone01Icon,
  Task01Icon,
  WorkHistoryIcon,
} from "@hugeicons/core-free-icons"
import { useAddFormReplaced } from "@/hooks/use-add-form-replaced"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { errorMessage } from "@/components/form-utils"
import { LoadMoreRecords } from "@/components/load-more-records"
import { RecordAddSheet } from "@/components/record-add-sheet"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordPage, RecordPageTabs } from "@/components/record-page"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  type RecordActionDefinition,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import { ScanCameraButton } from "@/components/scan-camera-button"
import { SearchField } from "@/components/search-field"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { CompactEmpty } from "@/components/compact-empty"
import { DatabaseBarButton, DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldError } from "@/components/ui/field"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  createWarrantyClaim,
  fetchWarrantyClaim,
  fetchWarrantySnapshotPage,
} from "@/lib/api"
import { isNotFound } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { staffLabel } from "@/lib/staff-labels"
import type {
  DeviceWarrantyView,
  WarrantyClaim,
  WarrantySnapshotPage,
  WarrantySnapshotPageRecord,
} from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  CLAIM_VIEWS_STORAGE_KEY,
  DEFAULT_CLAIM_VIEWS,
  claimColumns,
  useClaimSaves,
  type ClaimRow,
} from "./warranty-database"
import { CLAIM_ACTIONS_STORAGE_KEY } from "./warranty-register-views"
import { CoverageSection, DeviceSection, WarrantyTile } from "./warranty-shared"
import {
  deviceLabel,
  formatDate,
  primaryDeviceLabel,
  type ClaimRecord,
} from "./warranty-shared-model"
import { formatShop, shopDay } from "@/lib/shop-time"

type ClaimSection = "details" | "history"
type ClaimAction = "sale" | "device"

const CLAIM_ACTIONS: readonly RecordActionDefinition<ClaimAction>[] = [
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

const DEFAULT_CLAIM_ACTIONS: readonly ClaimAction[] = ["sale", "device"]

/**
 * Recording a claim note inside the claim sheet itself: choose the active
 * warranty (searched on the server, paged), then write the note. Saving
 * hands the new claim to the sheet, which then shows its profile. A rejected
 * save keeps the choice and the draft.
 */
function useClaimAdd({
  active,
  start,
  onCreated,
}: {
  /** The sheet is open on the add form. */
  active: boolean
  /** A warranty chosen before the form opened, from a device warranty. */
  start?: WarrantySnapshotPageRecord | null
  /** The new claim with its warranty: the sheet opens its profile. */
  onCreated: (record: ClaimRecord) => void
}) {
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const [warrantyId, setWarrantyId] = useState("")
  const [selectedRow, setSelectedRow] =
    useState<WarrantySnapshotPageRecord | null>(null)
  const [notes, setNotes] = useState("")
  const [sheetSearch, setSheetSearch] = useState("")
  const [settledSheetSearch, setSettledSheetSearch] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [seededFrom, setSeededFrom] = useState<string | null>(null)
  // A warranty picked on its own sheet starts the form already chosen.
  if (active && start && seededFrom !== start.snapshot.id) {
    setSeededFrom(start.snapshot.id)
    setWarrantyId(start.snapshot.id)
    setSelectedRow(start)
  }
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSettledSheetSearch(sheetSearch.trim()),
      250
    )
    return () => window.clearTimeout(timeout)
  }, [sheetSearch])
  const activePages = useInfiniteQuery({
    queryKey: keys.warrantyPages({
      scope: "claim",
      search: settledSheetSearch,
      status: "active",
    }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: WarrantySnapshotPage) =>
      lastPage.next_cursor ?? undefined,
    queryFn: ({ pageParam }) =>
      fetchWarrantySnapshotPage({
        search: settledSheetSearch || undefined,
        status: "active",
        cursor: pageParam,
      }),
    enabled: active,
  })
  const activeRows = useMemo(
    () =>
      activePages.data?.pages.flatMap(
        (page: WarrantySnapshotPage) => page.items
      ) ?? [],
    [activePages.data]
  )
  const loadError = activePages.isFetchNextPageError ? null : activePages.error
  const selectWarranty = (id: string) => {
    // BaseUI resets its value when the selected item unmounts from a
    // changing option list; that reset is never an explicit user choice.
    // Selection changes only via option pick; clearing happens on reset.
    if (!id) return
    setWarrantyId(id)
    setSelectedRow(
      activeRows.find((row) => row.snapshot.id === id) ??
        (selectedRow?.snapshot.id === id ? selectedRow : null)
    )
  }
  const warrantyOptions = useMemo(() => {
    const rows =
      selectedRow &&
      !activeRows.some((row) => row.snapshot.id === selectedRow.snapshot.id)
        ? [selectedRow, ...activeRows]
        : activeRows
    return rows.map((row) => ({
      value: row.snapshot.id,
      // A device sold more than once has one warranty per sale; the end
      // date tells them apart and is what a claim turns on.
      label: `${deviceLabel(row.device)} · Ends ${formatDate(row.snapshot.ends_on)}`,
    }))
  }, [activeRows, selectedRow])

  const problems = {
    warranty: selectedRow ? undefined : "Choose an active warranty.",
    notes: notes.trim() ? undefined : "Write the claim note.",
  }
  const warrantyProblem = submitted ? problems.warranty : undefined
  const notesProblem = submitted ? problems.notes : undefined

  function reset() {
    setWarrantyId("")
    setSelectedRow(null)
    setNotes("")
    setSheetSearch("")
    setSettledSheetSearch("")
    setSubmitted(false)
    setError(null)
    setSeededFrom(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    const target = selectedRow
    if (pending || !target || !notes.trim()) return
    setPending(true)
    setError(null)
    try {
      const created = await businessAction(() =>
        createWarrantyClaim({
          warranty_id: target.snapshot.id,
          notes: notes.trim(),
        })
      )
      void queryClient.invalidateQueries({ queryKey: keys.claims })
      toast.success("Claim note saved.")
      onCreated({
        claim: created,
        snapshot: target.snapshot,
        device: target.device,
      })
      reset()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setPending(false)
    }
  }

  const body = (
    <RecordSections>
      <RecordFieldSection title="Warranty">
        <RecordFieldRow label="Search" htmlFor="cl-warranty-search">
          <SearchField
            id="cl-warranty-search"
            aria-label="Search active warranties"
            value={sheetSearch}
            onValueChange={setSheetSearch}
            placeholder="Search IMEI, serial, brand or coverage…"
            clearLabel="Clear search active warranties"
            disabled={pending}
            end={
              <ScanCameraButton onScan={setSheetSearch} disabled={pending} />
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter") return
              // A scanner ends with Enter: it searches, never saves the claim.
              event.preventDefault()
              event.currentTarget.select()
            }}
          />
        </RecordFieldRow>
        <RecordFieldRow label="Device warranty" htmlFor="cl-warranty">
          <AppSelect
            id="cl-warranty"
            value={warrantyId}
            onChange={selectWarranty}
            placeholder="Active warranty"
            options={warrantyOptions}
            disabled={pending}
            aria-invalid={warrantyProblem ? true : undefined}
            aria-describedby={warrantyProblem ? "cl-warranty-error" : undefined}
          />
          {warrantyProblem ? (
            <FieldError id="cl-warranty-error">{warrantyProblem}</FieldError>
          ) : null}
          {activePages.isPending ? (
            <p className="text-xs text-muted-foreground">
              Loading active warranties…
            </p>
          ) : loadError ? (
            <ErrorAlert
              error={loadError}
              title="Could not load active warranties"
              onRetry={() => void activePages.refetch()}
            />
          ) : warrantyOptions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {settledSheetSearch
                ? "No active warranties match this search."
                : "No active warranties yet."}
            </p>
          ) : null}
          <LoadMoreRecords
            hasMore={Boolean(activePages.hasNextPage)}
            pending={activePages.isFetchingNextPage}
            onLoad={() => void activePages.fetchNextPage()}
            label="Load more warranties"
            pendingLabel="Loading warranties…"
          />
          {activePages.isFetchNextPageError ? (
            <p role="alert" className="text-sm text-destructive">
              More warranties could not be loaded.
            </p>
          ) : null}
        </RecordFieldRow>
      </RecordFieldSection>
      {selectedRow ? <CoverageSection snapshot={selectedRow.snapshot} /> : null}
      <RecordFieldSection title="Claim">
        <RecordFieldRow label="Claim note" htmlFor="cl-notes">
          <Textarea
            id="cl-notes"
            value={notes}
            disabled={pending}
            maxLength={4000}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Describe the customer-reported issue or conversation."
            aria-invalid={notesProblem ? true : undefined}
            aria-describedby={notesProblem ? "cl-notes-error" : undefined}
          />
          {notesProblem ? (
            <FieldError id="cl-notes-error">{notesProblem}</FieldError>
          ) : null}
        </RecordFieldRow>
      </RecordFieldSection>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Not saved</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </RecordSections>
  )

  return {
    /** The RecordAddSheet settings for the add form. */
    sheet: {
      title: "Record claim note",
      icon: Shield01Icon,
      // A warranty chosen before the form opened is not a change.
      dirty: Boolean(
        (warrantyId && warrantyId !== (seededFrom ?? "")) || notes.trim()
      ),
      pending,
      form: { onSubmit: submit, noValidate: true },
      footer: (
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save claim note"}
        </Button>
      ),
    },
    body,
    reset,
  }
}

/**
 * A claim note over the register in the shared database peek (DESIGN.md
 * "Database views"): the register's columns as its properties, where the
 * status and the note change in place as before (a closed claim note
 * cannot be reopened), then its details and history. In add mode the same
 * sheet records a new claim note, then shows it. With `presentation="page"`
 * (the viewer chose Full page) the claim fills the page in place of the
 * register: its page on the left, Details and History on the right.
 */
export function WarrantyClaimSheet({
  claimId,
  record,
  onClose,
  adding = false,
  addStart,
  onAdded,
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  claimId: string | undefined
  /** The register row (or the claim just saved): shows at once. */
  record: ClaimRecord | undefined
  onClose: () => void
  /** Open on the add form while no claim is shown. */
  adding?: boolean
  /** A warranty already chosen for the add form. */
  addStart?: WarrantySnapshotPageRecord | null
  onAdded?: (record: ClaimRecord) => void
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the claim when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (claimId: string) => void
}) {
  const { open, addMode, showAdd, viewId, addClosed } = useRecordAddMode({
    recordId: claimId,
    adding,
  })
  const add = useClaimAdd({
    active: addMode,
    start: addStart,
    onCreated: (created) => onAdded?.(created),
  })
  useAddFormReplaced({
    recordId: claimId,
    addMode,
    saving: add.sheet.pending,
    reset: add.reset,
  })
  const [heldRecord, setHeldRecord] = useState(record)
  if (
    record &&
    (record.claim !== heldRecord?.claim ||
      record.snapshot !== heldRecord?.snapshot)
  )
    setHeldRecord(record)
  const base =
    record ?? (!claimId && heldRecord?.claim.id === viewId ? heldRecord : null)
  const page = presentation === "page" && !addMode
  const exit = useDatabasePeekExit(Boolean(claimId) && !page)
  const detail = useQuery({
    queryKey: businessQueryKey(["warranty-claims", "one", viewId ?? ""]),
    queryFn: () => fetchWarrantyClaim(viewId ?? ""),
    enabled: open && Boolean(viewId) && !base?.claim.events,
  })
  const claim: WarrantyClaim | undefined = detail.data ?? base?.claim

  if (showAdd)
    return (
      <RecordAddSheet
        {...add.sheet}
        open={addMode}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        onCloseComplete={() => {
          addClosed()
          add.reset()
        }}
      >
        {add.body}
      </RecordAddSheet>
    )

  // The claim as a register row: the detail's claim (with its version and
  // history) beside the warranty and device the register row carried.
  const row: ClaimRow | undefined = claim
    ? {
        id: claim.id,
        claim,
        snapshot: base?.snapshot ?? null,
        device: base?.device ?? null,
      }
    : undefined

  // A claim note the shop does not have cannot appear by trying again.
  const loading = !viewId ? null : !claim && isNotFound(detail.error) ? (
    <ErrorAlert
      error={detail.error}
      title="Claim note not found"
      recovery="This claim note could not be found. Search for it in Claim notes."
    />
  ) : (
    <QueryGate
      isPending={!claim && detail.isPending}
      error={claim ? null : detail.error}
      onRetry={() => void detail.refetch()}
      isRetrying={detail.isFetching}
      errorTitle="Could not load claim note"
      recovery="This claim note could not be loaded. Check the connection and try again."
    >
      {null}
    </QueryGate>
  )
  const history = claim ? (
    <ClaimHistory
      claim={claim}
      error={detail.isError ? detail.error : null}
      onRetry={() => void detail.refetch()}
      retrying={detail.isFetching}
    />
  ) : null

  if (page)
    return (
      <RecordPage
        label="Claim note"
        onBack={onBack ?? onClose}
        headerActions={
          row ? (
            <ClaimActionsMenu
              place="page"
              row={row}
              layout="page"
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : undefined
        }
        aside={
          row ? (
            <ClaimSections
              key={row.id}
              layout="page"
              details={<ClaimDetails row={row} />}
              history={history}
            />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {row ? (
            <>
              {/* The page title names the device; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{claimTitle(row)}</bdi>
              </h1>
              <ClaimPeekPage key={row.id} row={row} chipRows />
            </>
          ) : (
            loading
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !viewId) return null
  return (
    <DatabasePeek
      label={`${row ? claimTitle(row) : "Claim note"}, claim note page`}
      noun="claim note"
      ids={ids}
      currentId={viewId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      editedAt={row?.claim.updated_at}
      actions={
        row ? (
          <ClaimActionsMenu
            place="peek"
            row={row}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
    >
      {row ? (
        <ClaimPeekPage
          key={row.id}
          row={row}
          sections={
            <ClaimSections
              layout="sheet"
              details={<ClaimDetails row={row} />}
              history={history}
            />
          }
        />
      ) : (
        loading
      )}
    </DatabasePeek>
  )
}

function claimTitle(row: ClaimRow) {
  return row.device ? primaryDeviceLabel(row.device) : "Warranty claim"
}

/** The sale the claim's warranty came from, and the device it covers. */
function claimLinks(row: ClaimRow) {
  return {
    saleId: row.snapshot?.sale_document_id ?? row.claim.sale_document_id,
    deviceId: row.device?.id ?? row.claim.device_id,
  }
}

/**
 * The claim note's page: its icon and device, the one-tap links, the
 * register's columns as properties (status and note change in place),
 * then the sections. The side peek shows it whole; the full page shows the
 * sections beside it.
 */
function ClaimPeekPage({
  row,
  sections,
  chipRows = false,
}: {
  row: ClaimRow
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
  /** Two rows of chips (the full page's left column). */
  chipRows?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        {/* The device comes from the warranty, so the name only shows. */}
        <DatabasePageTitle
          leading={<WarrantyTile size="hero" />}
          value={claimTitle(row)}
          label="Device"
        />
        <div className="ps-6">
          <ClaimActionChips row={row} rows={chipRows} />
        </div>
        <ClaimProperties row={row} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Claim notes register's columns as the page's properties, in the
 * open view's order and names: hiding, renaming or moving one here changes
 * the table too. Status and note save on choice, on Enter or on leaving.
 */
function ClaimProperties({ row }: { row: ClaimRow }) {
  const { saves, closeDialog } = useClaimSaves()
  const views = useDatabaseViews(
    CLAIM_VIEWS_STORAGE_KEY,
    DEFAULT_CLAIM_VIEWS,
    "status"
  )
  const columns = useMemo(() => claimColumns(saves), [saves])
  return (
    <>
      <DatabaseProperties
        row={row}
        columns={columns}
        views={views}
        label="Claim note properties"
        idPrefix={`claim-${row.id}`}
      />
      {closeDialog}
    </>
  )
}

/** The one-tap links: the sale the warranty came from and the device. */
function ClaimActionChips({ row, rows }: { row: ClaimRow; rows: boolean }) {
  const { saleId, deviceId } = claimLinks(row)
  return (
    <RecordActionChips
      label="Claim actions"
      actions={CLAIM_ACTIONS}
      defaults={DEFAULT_CLAIM_ACTIONS}
      storageKey={CLAIM_ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      rows={rows}
      chip={(action) => {
        switch (action) {
          case "sale":
            return saleId ? (
              <Link
                to="/documents/$documentId"
                params={{ documentId: saleId }}
                aria-label="View sale"
                className={ACTION_CHIP_CLASS}
              >
                <ActionChipLabel icon={Invoice01Icon} label="Sale" />
              </Link>
            ) : null
          case "device":
            return deviceId ? (
              <Link
                to="/devices"
                search={{ device: deviceId }}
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
 * The ⋯ menu of a claim note's page, the same in the side peek and on the
 * full page: how it opens (Drawer or Full page), its sale and device, the
 * support reference and its day on the calendar. On the full page it sits
 * in the header beside Drawer or Full page, which phones fold into it.
 */
function ClaimActionsMenu({
  row,
  layout,
  showLayout,
  onLayoutChange,
  place,
}: {
  row: ClaimRow
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
}) {
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const { saleId, deviceId } = claimLinks(row)
  const menuLabel = `More for ${claimTitle(row)}`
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
              <DropdownMenuSeparator />
            </>
          ) : null}
          {saleId || deviceId ? (
            <>
              <DropdownMenuGroup>
                {saleId ? (
                  <DropdownMenuItem
                    render={
                      <Link
                        to="/documents/$documentId"
                        params={{ documentId: saleId }}
                      />
                    }
                  >
                    <HugeiconsIcon icon={Invoice01Icon} aria-hidden="true" />
                    Open sale
                  </DropdownMenuItem>
                ) : null}
                {deviceId ? (
                  <DropdownMenuItem
                    render={
                      <Link to="/devices" search={{ device: deviceId }} />
                    }
                  >
                    <HugeiconsIcon icon={SmartPhone01Icon} aria-hidden="true" />
                    Open device
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            <DropdownMenuItem
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(row.claim.id)
                  toast.success("Support reference copied.")
                } catch {
                  toast.error("The support reference could not be copied.")
                }
              }}
            >
              <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
              Copy support reference
            </DropdownMenuItem>
            <ShowOnCalendarItem day={shopDay(row.claim.created_at)} />
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/**
 * What the properties do not show: the support reference, the device's
 * IMEI and serial numbers and the coverage saved at sale. A claim opened
 * from a link has no register row, so its own saved coverage shows.
 */
function ClaimDetails({ row }: { row: ClaimRow }) {
  const { claim } = row
  const snapshot: Pick<
    DeviceWarrantyView,
    "status" | "starts_on" | "ends_on" | "coverage_text"
  > | null =
    row.snapshot ??
    (claim.coverage_text !== undefined
      ? {
          status: "",
          starts_on: claim.starts_on ?? null,
          ends_on: claim.ends_on ?? null,
          coverage_text: claim.coverage_text,
        }
      : null)
  return (
    <RecordSections>
      <RecordSection title="Claim">
        <RecordRow label="Support reference">
          <bdi className="min-w-0 break-all text-muted-foreground">
            {claim.id}
          </bdi>
        </RecordRow>
      </RecordSection>
      <DeviceSection device={row.device} />
      <CoverageSection snapshot={snapshot} />
    </RecordSections>
  )
}

function ClaimHistory({
  claim,
  error,
  onRetry,
  retrying,
}: {
  claim: WarrantyClaim
  error: unknown
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {error ? (
        <ErrorAlert
          error={error}
          title="Could not load claim history"
          onRetry={onRetry}
          isRetrying={retrying}
        />
      ) : null}
      {claim.events?.length ? (
        <ol className="flex flex-col gap-3 border-s ps-4 text-sm">
          {claim.events.map((event, index) => (
            <li key={`${event.created_at}-${index}`}>
              <p className="font-medium">
                {event.from_status
                  ? `${staffLabel(event.from_status)} → ${staffLabel(event.to_status)}`
                  : staffLabel(event.to_status)}
              </p>
              <p className="text-muted-foreground">
                {formatShop(event.created_at)}
              </p>
              {event.notes_snapshot ? (
                <p className="mt-1 whitespace-pre-wrap">
                  {event.notes_snapshot}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      ) : error ? null : (
        <CompactEmpty kind="nothing-yet">No status changes yet</CompactEmpty>
      )}
    </div>
  )
}

/** The claim's tabs, in the peek under its page and beside the full page. */
function ClaimSections({
  layout,
  details,
  history,
}: {
  layout: "sheet" | "page"
  details: ReactNode
  history: ReactNode
}) {
  const [section, setSection] = useState<ClaimSection>("details")
  const spacing = layout === "page" ? "mt-0" : "mt-2"
  return (
    <Tabs
      value={section}
      onValueChange={(value) => setSection(value as ClaimSection)}
      className="min-w-0"
    >
      <RecordPageTabs
        layout={layout}
        list={
          <TabsList variant="scroll" aria-label="Claim sections">
            <TabsTrigger value="details">
              <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
              Details
            </TabsTrigger>
            <TabsTrigger value="history">
              <HugeiconsIcon icon={WorkHistoryIcon} aria-hidden="true" />
              History
            </TabsTrigger>
          </TabsList>
        }
      >
        <TabsContent value="details" className={spacing}>
          {details}
        </TabsContent>
        <TabsContent value="history" className={spacing}>
          {history}
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}
