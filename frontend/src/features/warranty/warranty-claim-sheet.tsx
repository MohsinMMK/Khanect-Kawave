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
  CalendarAdd01Icon,
  InformationCircleIcon,
  Invoice01Icon,
  Note01Icon,
  Search01Icon,
  Shield01Icon,
  SmartPhone01Icon,
  StatusIcon,
  Task01Icon,
  WorkHistoryIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { InlineField } from "@/components/inline-field"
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
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageTabs,
} from "@/components/record-page"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { SearchField } from "@/components/search-field"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldError } from "@/components/ui/field"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  createWarrantyClaim,
  fetchWarrantyClaim,
  fetchWarrantySnapshotPage,
  patchWarrantyClaim,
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

import { CLAIM_ACTIONS_STORAGE_KEY } from "./warranty-register-views"
import {
  ClaimStatusDot,
  CoverageSection,
  DeviceSection,
  WarrantyTile,
} from "./warranty-shared"
import {
  CLAIM_STATUSES,
  deviceLabel,
  formatDate,
  isClaimStatus,
  primaryDeviceLabel,
  type ClaimRecord,
} from "./warranty-shared-model"
import { formatQatarDay } from "@/lib/qatar"

type ClaimSection = "details" | "history"
type ClaimAction = "status" | "sale" | "device"

const CLAIM_ACTIONS: readonly RegisterViewDefinition<ClaimAction>[] = [
  {
    value: "status",
    label: "Status",
    description: "Mark the claim open, reviewed or closed",
    icon: StatusIcon,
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

const DEFAULT_CLAIM_ACTIONS: readonly ClaimAction[] = [
  "status",
  "sale",
  "device",
]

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
      label: `${deviceLabel(row.device)} · ${formatDate(row.snapshot.starts_on)}`,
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
        <RecordFieldRow
          icon={Search01Icon}
          label="Search"
          htmlFor="cl-warranty-search"
        >
          <SearchField
            id="cl-warranty-search"
            aria-label="Search active warranties"
            value={sheetSearch}
            onValueChange={setSheetSearch}
            placeholder="Search IMEI, serial, brand or coverage…"
            clearLabel="Clear search active warranties"
            disabled={pending}
          />
        </RecordFieldRow>
        <RecordFieldRow
          icon={Shield01Icon}
          label="Device warranty"
          htmlFor="cl-warranty"
        >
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
        <RecordFieldRow icon={Note01Icon} label="Claim note" htmlFor="cl-notes">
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
 * A claim note over the register: its status, note, device and the
 * warranty saved at sale, with the status change as the one action. In add
 * mode the same sheet records a new claim note, then shows it. With
 * `presentation="page"` (the viewer chose Full page) the claim fills the
 * page in place of the register, laid out like the customer's: chips and
 * details on the left, History on the right.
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

  const snapshot: Pick<
    DeviceWarrantyView,
    "status" | "starts_on" | "ends_on" | "coverage_text"
  > | null = base
    ? base.snapshot
    : claim && claim.coverage_text !== undefined
      ? {
          status: "",
          starts_on: claim.starts_on ?? null,
          ends_on: claim.ends_on ?? null,
          coverage_text: claim.coverage_text,
        }
      : null
  const device = base?.device ?? null
  const saleId = base?.snapshot?.sale_document_id ?? claim?.sale_document_id
  const deviceId = device?.id ?? claim?.device_id
  const title = device ? primaryDeviceLabel(device) : "Warranty claim"
  const description = claim
    ? `${staffLabel(claim.status)} claim note`
    : undefined

  const chips = (rows: boolean) =>
    claim ? (
      <RecordActionChips
        label="Claim actions"
        actions={CLAIM_ACTIONS}
        defaults={DEFAULT_CLAIM_ACTIONS}
        storageKey={CLAIM_ACTIONS_STORAGE_KEY}
        words={ACTION_PICKER_WORDS}
        rows={rows}
        chip={(action) => {
          switch (action) {
            case "status":
              // A closed claim cannot be reopened.
              return claim.status === "closed" ? null : (
                <ClaimStatusMenu claim={claim} />
              )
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
                  to="/devices/$deviceId"
                  params={{ deviceId }}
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

  const headerActions = claim ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More claim actions">
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(claim.id)
                toast.success("Support reference copied.")
              } catch {
                toast.error("The support reference could not be copied.")
              }
            }}
          >
            Copy support reference
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </SheetMoreMenu>
    </>
  ) : undefined

  const details = claim ? (
    <ClaimDetails claim={claim} snapshot={snapshot} device={device} />
  ) : null
  const history = claim ? (
    <ClaimHistory
      claim={claim}
      error={detail.isError ? detail.error : null}
      onRetry={() => void detail.refetch()}
      retrying={detail.isFetching}
    />
  ) : null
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

  if (page)
    return (
      <RecordPage
        label="Claim note"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          claim ? (
            <ClaimSections
              key={claim.id}
              layout="page"
              details={details}
              history={history}
            />
          ) : undefined
        }
      >
        {claim ? (
          <>
            <RecordPageIdentity
              leading={<WarrantyTile size="hero" />}
              title={title}
              description={description}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>{details}</RecordPageDetails>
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
      title={title}
      headerLayout="record"
      titleLeading={<WarrantyTile size="sm" />}
      description={description}
      headerRow={chips(false)}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions ?? null}
      footer={null}
    >
      {claim ? (
        <ClaimSections
          key={claim.id}
          layout="sheet"
          details={details}
          history={history}
        />
      ) : (
        loading
      )}
    </FormSheet>
  )
}

function ClaimDetails({
  claim,
  snapshot,
  device,
}: {
  claim: WarrantyClaim
  snapshot: Pick<
    DeviceWarrantyView,
    "status" | "starts_on" | "ends_on" | "coverage_text"
  > | null
  device: ClaimRecord["device"]
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const recorded = formatQatarDay(claim.created_at, null)
  const changed = formatQatarDay(claim.updated_at, null)
  async function saveNote(notes: string) {
    await businessAction(() =>
      patchWarrantyClaim(claim.id, {
        expected_version: claim.version ?? 1,
        notes: notes.trim(),
      })
    )
    await queryClient.invalidateQueries({ queryKey: keys.claims })
  }
  return (
    <RecordSections>
      <RecordSection title="Claim">
        <RecordRow icon={StatusIcon} label="Status">
          <ClaimStatusDot value={claim.status} />
        </RecordRow>
        <InlineField
          icon={Note01Icon}
          label="Note"
          value={claim.notes}
          addLabel="Add a note"
          canEdit
          editor={{ kind: "multiline", maxLength: 4000 }}
          validate={(value) =>
            value.trim() ? undefined : "Write the claim note."
          }
          onSave={saveNote}
        />
        {recorded ? (
          <RecordRow icon={CalendarAdd01Icon} label="Recorded">
            {recorded}
          </RecordRow>
        ) : null}
        {changed && changed !== recorded ? (
          <RecordRow icon={WorkHistoryIcon} label="Last changed">
            {changed}
          </RecordRow>
        ) : null}
        <RecordRow icon={InformationCircleIcon} label="Support reference">
          <bdi className="min-w-0 break-all text-muted-foreground">
            {claim.id}
          </bdi>
        </RecordRow>
      </RecordSection>
      <DeviceSection device={device} />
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
                {new Date(event.created_at).toLocaleString()}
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
        <p className="text-sm text-muted-foreground">No status changes yet</p>
      )}
    </div>
  )
}

/**
 * The claim's tabs: Details and History in the drawer; History alone on the
 * full page, which shows the details in its left column.
 */
function ClaimSections({
  layout,
  details,
  history,
}: {
  layout: "sheet" | "page"
  details: ReactNode
  history: ReactNode
}) {
  const fullPage = layout === "page"
  const [section, setSection] = useState<ClaimSection>("details")
  return (
    <Tabs
      value={fullPage ? "history" : section}
      onValueChange={(value) => setSection(value as ClaimSection)}
      className="min-w-0"
    >
      <RecordPageTabs
        layout={layout}
        list={
          <TabsList variant="bar" aria-label="Claim sections">
            {fullPage ? null : (
              <TabsTrigger value="details">
                <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
                Details
              </TabsTrigger>
            )}
            <TabsTrigger value="history">
              <HugeiconsIcon icon={WorkHistoryIcon} aria-hidden="true" />
              History
            </TabsTrigger>
          </TabsList>
        }
      >
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            {details}
          </TabsContent>
        )}
        <TabsContent value="history" className={fullPage ? "mt-0" : "mt-2"}>
          {history}
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

/**
 * The Status chip: pick open, reviewed or closed. It changes the claim note
 * only, never the warranty, and a toast confirms the change.
 */
function ClaimStatusMenu({ claim }: { claim: WarrantyClaim }) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  async function change(next: string) {
    if (pending || !isClaimStatus(next) || next === claim.status) return
    setPending(true)
    try {
      await businessAction(() =>
        patchWarrantyClaim(claim.id, {
          expected_version: claim.version ?? 1,
          status: next,
        })
      )
      void queryClient.invalidateQueries({ queryKey: keys.claims })
      toast.success("Claim status updated.")
    } catch (caught) {
      toast.error("Claim status not changed.", {
        description: errorMessage(caught),
      })
    } finally {
      setPending(false)
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Update status"
            disabled={pending}
          />
        }
      >
        <ActionChipLabel icon={StatusIcon} label="Status" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Claim status</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={claim.status}
            onValueChange={(value) => void change(String(value))}
          >
            {CLAIM_STATUSES.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
