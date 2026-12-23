import { useMemo, useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Settings01Icon, Shield01Icon } from "@hugeicons/core-free-icons"
import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { sortViewRows } from "@/components/database/database-engine"
import {
  viewSorts,
  type DatabaseColumn,
  type DatabaseView,
} from "@/components/database/database-model"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type {
  DatabaseLegacyLink,
  DatabaseRecordSlot,
  DatabaseRegisterPageOptions,
  DatabaseRegisterUrl,
} from "@/components/database/use-database-register-page"
import { HeldByAddress } from "@/components/held-by-address"
import { useSheetLayout } from "@/components/record-sheet-model"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { passesServerRules } from "@/components/database/database-server-rules"
import { useFitBandLabels } from "@/hooks/use-fit-band-labels"
import { useIsMobile } from "@/hooks/use-mobile"
import { fetchWarrantyPolicies } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { isBooksRole, isOwner } from "@/lib/roles"
import type { WarrantySnapshotPageRecord } from "@/lib/types"

import { WarrantyClaimSheet } from "./warranty-claim-sheet"
import {
  CLAIM_VIEWS_STORAGE_KEY,
  DEFAULT_CLAIM_VIEWS,
  DEFAULT_DEVICE_WARRANTY_VIEWS,
  DEFAULT_TERM_VIEWS,
  DEVICE_WARRANTY_VIEWS_STORAGE_KEY,
  WARRANTY_TERMS_VIEWS_STORAGE_KEY,
  claimColumns,
  claimFace,
  claimFilters,
  claimGroups,
  claimRowLabel,
  deviceWarrantyColumns,
  deviceWarrantyFace,
  deviceWarrantyFilters,
  deviceWarrantyGroups,
  deviceWarrantyRowLabel,
  termColumns,
  termFace,
  termFilters,
  termGroups,
  termInView,
  termRowLabel,
  termSearchText,
  useClaimSaves,
  type ClaimRow,
  type DeviceRow,
  type TermRow,
} from "./warranty-database"
import { WarrantyPolicySheet } from "./warranty-policy-sheet"
import {
  WARRANTY_PAGE_SIZE,
  claimQueryOf,
  claimRegisterKey,
  deviceQueryOf,
  deviceRegisterKey,
  fetchClaimRows,
  fetchDeviceRows,
  statusLane,
  useDeviceRegisterAnswered,
  useLoadedClaim,
  useLoadedDeviceWarranty,
  type WarrantyRegisterQuery,
} from "./warranty-register-query"
import { warrantyTab, type WarrantySearch } from "./warranty-register-search"
import {
  CLAIM_LAYOUT_STORAGE_KEY,
  SNAPSHOT_LAYOUT_STORAGE_KEY,
  WARRANTY_VIEWS,
} from "./warranty-register-views"
import type { ClaimRecord, WarrantyTab } from "./warranty-shared-model"
import { useWarrantySnapshotLookup } from "./warranty-snapshot-lookup"
import { WarrantySnapshotSheet } from "./warranty-snapshot-sheet"
import { WarrantyTermPeek } from "./warranty-term-peek"

const LANE_PAGE_SIZE = 25
/** Warranty terms only peek; this choice is never offered or saved. */
const TERM_LAYOUT_STORAGE_KEY = "kawave.warranty-terms.layout.v1"

const rowIdOf = (row: { id: string }) => row.id

/** An older link's status opens the shown register's view for it, once. */
const STATUS_LINK: DatabaseLegacyLink<WarrantySearch> = {
  when: (search) => Boolean(search.status),
  view: (view, search) => view.filters.status?.[0] === search.status,
  drop: { status: undefined },
}

/** The records a register opens; one shows at a time. */
const RECORD_KEYS = ["claim", "warranty", "term"] as const

/** What every register on the page shares: the URL, the title band and the claim form. */
type WarrantyPage = {
  search: WarrantySearch
  onSearchChange: (patch: Partial<WarrantySearch>) => void
  /** The URL as the registers write it: opening one record closes the others. */
  url: DatabaseRegisterUrl<WarrantySearch>
  books: boolean
  /** Owners also reach Settings › Warranty from the terms register. */
  owner: boolean
  policies: UseQueryResult<TermRow[]>
  titleBand: DatabaseRegisterPageOptions<
    unknown,
    unknown,
    WarrantySearch
  >["titleBand"]
  moreActions: DatabaseRegisterPageOptions<
    unknown,
    unknown,
    WarrantySearch
  >["moreActions"]
  /** Record claim note's add form, open from any register. */
  claim: {
    adding: boolean
    addStart: WarrantySnapshotPageRecord | null
    /** The claim just saved, while the address catches up. */
    addedId: string | null
    saved: ClaimRecord | null
    added: (record: ClaimRecord) => void
    reset: () => void
  }
  recordClaim: (record: WarrantySnapshotPageRecord) => void
  /** Sheets that are no register's record (New warranty terms). */
  after: ReactNode
}

/**
 * `/warranties`: three shared database registers (DESIGN.md "Database
 * views") on one page, switched in the title band: Claim notes, Device
 * warranties and Warranty terms. Each is a `DatabaseRegisterPage` with its
 * own saved views (status filters, sort, board, columns) in this browser.
 * Claim notes and device warranties search and filter on the server; terms
 * are all loaded and filter here.
 *
 * A claim note opens in the side peek (`claim=<id>`) or its full page in
 * place of the registers; its status and note change in place. A device
 * warranty opens the same way (`warranty=<id>`) and only shows, as it was
 * saved with its sale. Warranty terms open in the side peek (`term=<id>`)
 * and only show. A record stays open across a register switch. Record
 * claim note opens the add form, which turns into the saved claim note's
 * peek.
 */
export function WarrantyWorkspace({
  search,
  onSearchChange,
  onSearchPush,
}: {
  /** The page's URL state: register, search and the open record. */
  search: WarrantySearch
  onSearchChange: (patch: Partial<WarrantySearch>) => void
  /** The same change as a new history entry (a record's full page). */
  onSearchPush?: (patch: Partial<WarrantySearch>) => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const owner = user ? isOwner(user.role) : false
  const isMobile = useIsMobile()
  const [switchElement, setSwitchElement] = useState<HTMLElement | null>(null)
  useFitBandLabels(switchElement)
  const activeTab = warrantyTab(search)
  const [policyOpen, setPolicyOpen] = useState(false)

  const policies = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
  })

  // Record claim note opens the claim sheet on its add form. A saved claim
  // shows from its id at once while the address catches up, so the sheet
  // turns into the claim without closing.
  const [adding, setAdding] = useState(false)
  const [addStart, setAddStart] = useState<WarrantySnapshotPageRecord | null>(
    null
  )
  const [addedId, setAddedId] = useState<string | null>(null)
  if (addedId && search.claim === addedId) setAddedId(null)
  const [savedRecord, setSavedRecord] = useState<ClaimRecord | null>(null)
  // A claim note a link opened in place of the add form ends it, so leaving
  // that claim does not bring the form back.
  const [seenClaim, setSeenClaim] = useState(search.claim)
  if (search.claim !== seenClaim) {
    setSeenClaim(search.claim)
    if (search.claim) setAdding(false)
  }

  function resetClaim() {
    setAdding(false)
    setAddedId(null)
    setSavedRecord(null)
  }
  function claimAdded(record: ClaimRecord) {
    // The add hook already said "Claim note saved."; show the claim.
    setAdding(false)
    setAddStart(null)
    setSavedRecord(record)
    setAddedId(record.claim.id)
    // Show the new claim in Claim notes, without a search.
    onSearchChange({
      tab: undefined,
      q: undefined,
      status: undefined,
      claim: record.claim.id,
      warranty: undefined,
      term: undefined,
    })
  }
  function recordClaim(record: WarrantySnapshotPageRecord) {
    setAddStart(record)
    onSearchChange({ warranty: undefined, claim: undefined })
    setAdding(true)
  }

  // Opening a record from a register closes any other open record, so one
  // peek shows at a time; closing a claim note ends its add form too.
  function oneRecord(patch: Partial<WarrantySearch>): Partial<WarrantySearch> {
    if (patch.claim !== undefined) setAdding(false)
    else if ("claim" in patch) resetClaim()
    if (RECORD_KEYS.every((key) => patch[key] === undefined)) return patch
    return { claim: undefined, warranty: undefined, term: undefined, ...patch }
  }

  // Each register starts with its own search, so it clears on a switch.
  function openTab(next: WarrantyTab) {
    onSearchChange({
      tab: next === "claims" ? undefined : next,
      q: undefined,
      status: undefined,
    })
  }

  // The register switch: in the title band on wider screens, its own row
  // on phones. Every register shows its name while the band has room;
  // when the title, the switch and Record claim note would not fit on one
  // line, the other registers show their icon alone, as view tabs do
  // (`useFitBandLabels`).
  const registerSwitch = (
    <TabsList
      ref={isMobile ? undefined : setSwitchElement}
      variant={isMobile ? "scroll" : "toolbar"}
      aria-label="Warranty registers"
    >
      {WARRANTY_VIEWS.map((option) => (
        <TabsTrigger
          key={option.value}
          value={option.value}
          aria-label={option.label}
        >
          {option.icon ? (
            <HugeiconsIcon icon={option.icon} aria-hidden="true" />
          ) : null}
          <span
            aria-hidden="true"
            className={
              isMobile || option.value === activeTab
                ? undefined
                : "in-data-[labels=icons]:sr-only"
            }
          >
            {option.label}
          </span>
        </TabsTrigger>
      ))}
    </TabsList>
  )

  const page: WarrantyPage = {
    search,
    onSearchChange,
    url: {
      search,
      onChange: (patch) => onSearchChange(oneRecord(patch)),
      onPush: onSearchPush
        ? (patch) => onSearchPush(oneRecord(patch))
        : undefined,
    },
    books,
    owner,
    policies,
    titleBand: {
      view: registerSwitch,
      actions: isMobile ? undefined : registerSwitch,
      primaryAction: {
        label: "Record claim note",
        // The short label is part of the full one, so saying what is shown
        // presses the button.
        shortLabel: "Record",
        onClick: () => {
          setAddStart(null)
          setAdding(true)
          onSearchChange({
            claim: undefined,
            warranty: undefined,
            term: undefined,
          })
        },
      },
    },
    moreActions: books
      ? [{ label: "New warranty terms", onSelect: () => setPolicyOpen(true) }]
      : [],
    claim: {
      adding,
      addStart,
      addedId,
      saved: savedRecord,
      added: claimAdded,
      reset: resetClaim,
    },
    recordClaim,
    after: books ? (
      <WarrantyPolicySheet open={policyOpen} onOpenChange={setPolicyOpen} />
    ) : null,
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => openTab(value as WarrantyTab)}
      className="min-w-0"
    >
      {activeTab === "claims" ? (
        <ClaimRegister key="claims" page={page} />
      ) : activeTab === "devices" ? (
        <DeviceRegister key="devices" page={page} />
      ) : (
        <TermRegister key="policies" page={page} />
      )}
    </Tabs>
  )
}

/* Registers ---------------------------------------------------------------- */

const TITLE = "Warranties"
const MORE_LABEL = "More warranty actions"

/**
 * Claim notes and device warranties: the server lists newest first and
 * cannot sort, so every sort orders the loaded rows, and a Status rule the
 * query cannot say is tested on them.
 */
function loadedRowRules<R>(columns: readonly DatabaseColumn<R>[]) {
  return {
    sortRows: (rows: readonly R[], view: DatabaseView) =>
      sortViewRows(rows, columns, viewSorts(view)),
    rowInView: (row: R, view: DatabaseView) =>
      passesServerRules(row, view, columns),
  }
}

function ClaimRegister({ page }: { page: WarrantyPage }) {
  const { saves: claimSaves, closeDialog } = useClaimSaves()
  const columns = useMemo(() => claimColumns(claimSaves), [claimSaves])
  const groups = useMemo(() => claimGroups(claimSaves), [claimSaves])
  const filters = useMemo(() => claimFilters(), [])
  return (
    <WarrantyFrame tab="claims" page={page}>
      <DatabaseRegisterPage<ClaimRow, WarrantyRegisterQuery, WarrantySearch>
        definition={{
          title: TITLE,
          icon: Shield01Icon,
          moreLabel: MORE_LABEL,
          noun: ["claim note", "claim notes"],
          label: () => "Claim notes",
          views: {
            storageKey: CLAIM_VIEWS_STORAGE_KEY,
            defaults: DEFAULT_CLAIM_VIEWS,
            firstGroup: "status",
          },
          columns,
          filters,
          groups,
          rowId: rowIdOf,
          rowLabel: claimRowLabel,
          face: claimFace,
          rowMuted: (row) => row.claim.status === "closed",
          ...loadedRowRules(columns),
          search: {
            label: "Search claim notes",
            placeholder: "Search IMEI, serial, brand, note or status…",
            scan: true,
          },
          source: {
            kind: "paged",
            queryOf: claimQueryOf,
            queryKey: claimRegisterKey,
            fetchPage: fetchClaimRows,
            pageSize: WARRANTY_PAGE_SIZE,
            lanes: { status: statusLane },
            lanePageSize: LANE_PAGE_SIZE,
          },
          empty: {
            icon: Shield01Icon,
            words: ({ searched }) => ({
              title: searched
                ? "No matching claim notes"
                : "No claim notes yet",
              description: searched ? "Clear the search." : undefined,
              filtered: searched,
            }),
          },
          loadError: {
            title: "Could not load claim notes",
            recovery:
              "Claim notes or their saved device context could not be loaded. Try again.",
          },
        }}
        url={{ ...page.url, pin: {} }}
        legacy={[STATUS_LINK]}
        record={{
          key: "claim",
          layoutStorageKey: CLAIM_LAYOUT_STORAGE_KEY,
          fullPage: "in-place",
          render: (slot) => <ClaimRecordSheet slot={slot} page={page} />,
        }}
        moreActions={page.moreActions}
        titleBand={page.titleBand}
      />
      {closeDialog}
    </WarrantyFrame>
  )
}

function DeviceRegister({ page }: { page: WarrantyPage }) {
  const columns = useMemo(() => deviceWarrantyColumns(), [])
  const groups = useMemo(() => deviceWarrantyGroups(), [])
  const filters = useMemo(() => deviceWarrantyFilters(), [])
  return (
    <WarrantyFrame tab="devices" page={page}>
      <DatabaseRegisterPage<DeviceRow, WarrantyRegisterQuery, WarrantySearch>
        definition={{
          title: TITLE,
          icon: Shield01Icon,
          moreLabel: MORE_LABEL,
          noun: ["device warranty", "device warranties"],
          label: () => "Device warranties",
          views: {
            storageKey: DEVICE_WARRANTY_VIEWS_STORAGE_KEY,
            defaults: DEFAULT_DEVICE_WARRANTY_VIEWS,
            firstGroup: "status",
          },
          columns,
          filters,
          groups,
          rowId: rowIdOf,
          rowLabel: deviceWarrantyRowLabel,
          face: deviceWarrantyFace,
          rowMuted: (row) => row.snapshot.status !== "active",
          ...loadedRowRules(columns),
          search: {
            label: "Search device warranties",
            placeholder: "Search IMEI, serial, brand or coverage…",
            scan: true,
          },
          source: {
            kind: "paged",
            queryOf: deviceQueryOf,
            queryKey: deviceRegisterKey,
            fetchPage: fetchDeviceRows,
            pageSize: WARRANTY_PAGE_SIZE,
            lanes: { status: statusLane },
            lanePageSize: LANE_PAGE_SIZE,
          },
          empty: {
            icon: Shield01Icon,
            words: ({ searched }) => ({
              title: searched
                ? "No matching device warranties"
                : "No device warranties",
              description: searched ? "Clear the search." : undefined,
              filtered: searched,
            }),
          },
          loadError: {
            title: "Could not load device warranties",
            recovery:
              "Device warranties or IMEI and serial numbers could not be loaded. Try again.",
          },
        }}
        url={{ ...page.url, pin: { tab: "devices" } }}
        legacy={[STATUS_LINK]}
        record={{
          key: "warranty",
          layoutStorageKey: SNAPSHOT_LAYOUT_STORAGE_KEY,
          fullPage: "in-place",
          render: (slot) => <SnapshotRecordSheet slot={slot} page={page} />,
        }}
        moreActions={page.moreActions}
        titleBand={page.titleBand}
      />
    </WarrantyFrame>
  )
}

function TermRegister({ page }: { page: WarrantyPage }) {
  const { policies, books, owner } = page
  const columns = useMemo(() => termColumns(), [])
  const groups = useMemo(() => termGroups(), [])
  const filters = useMemo(() => termFilters(), [])
  const anyTerms = Boolean(policies.data?.length)
  return (
    <WarrantyFrame tab="policies" page={page}>
      <DatabaseRegisterPage<TermRow, unknown, WarrantySearch>
        definition={{
          title: TITLE,
          icon: Shield01Icon,
          moreLabel: MORE_LABEL,
          noun: ["warranty terms", "warranty terms"],
          label: () => "Warranty terms",
          views: {
            storageKey: WARRANTY_TERMS_VIEWS_STORAGE_KEY,
            defaults: DEFAULT_TERM_VIEWS,
            firstGroup: "status",
          },
          columns,
          filters,
          groups,
          rowId: rowIdOf,
          rowLabel: termRowLabel,
          face: termFace,
          rowMuted: (term) => !term.is_active,
          search: {
            label: "Search warranty terms",
            placeholder: "Search name, coverage or status…",
          },
          // Terms filter on the settled search like the other registers, so
          // every register changes at the same moment.
          source: {
            kind: "client",
            rows: policies.data,
            status: policies,
            match: termInView,
            searchText: termSearchText,
          },
          empty: {
            icon: Shield01Icon,
            words: ({ searched }) => ({
              title: anyTerms
                ? "No matching warranty terms"
                : "No warranty terms yet",
              description: searched
                ? "Clear the search."
                : anyTerms || books
                  ? undefined
                  : "Only the owner or accountant can add them.",
              filtered: searched,
              readOnly: !books,
            }),
          },
          loadError: {
            title: "Could not load warranty terms",
            recovery: "Warranty terms could not be loaded. Try again.",
          },
        }}
        url={{ ...page.url, pin: { tab: "policies" } }}
        legacy={[STATUS_LINK]}
        record={{
          key: "term",
          layoutStorageKey: TERM_LAYOUT_STORAGE_KEY,
          // Terms only peek.
          fullPage: { open: (term) => page.url.onChange({ term: term.id }) },
          render: (slot) => (
            <WarrantyTermPeek
              termId={slot.id}
              term={policies.data?.find((term) => term.id === slot.id)}
              loading={policies}
              ids={slot.ids}
              onSwitch={slot.onSwitch}
              onClose={slot.onClose}
            />
          ),
        }}
        moreActions={
          owner
            ? [
                ...(page.moreActions ?? []),
                {
                  label: "Warranty settings",
                  icon: Settings01Icon,
                  // A link, so the page keeps its address in history.
                  render: (
                    <Link
                      to="/settings/$section"
                      params={{ section: "warranty" }}
                    />
                  ),
                },
              ]
            : page.moreActions
        }
        titleBand={page.titleBand}
      />
    </WarrantyFrame>
  )
}

/* Records ------------------------------------------------------------------ */

/** The claim note register's own record: the open claim or the add form. */
function ClaimRecordSheet({
  slot,
  page,
}: {
  slot: DatabaseRecordSlot<ClaimRow>
  page: WarrantyPage
}) {
  const { claim } = page
  const claimId = slot.id ?? claim.addedId ?? undefined
  const loaded = useLoadedClaim(slot.row ? undefined : claimId)
  const record =
    slot.row ??
    loaded ??
    (claim.saved && claim.saved.claim.id === claimId ? claim.saved : undefined)
  return (
    <WarrantyClaimSheet
      sheetLayout={slot.sheetLayout}
      presentation={slot.presentation}
      onBack={slot.onBack}
      claimId={claimId}
      record={record}
      adding={claim.adding}
      addStart={claim.addStart}
      onClose={slot.onClose}
      ids={slot.ids}
      onSwitch={slot.onSwitch}
      onAdded={(saved) => {
        slot.onAdded(saved.claim.id)
        claim.added(saved)
      }}
    />
  )
}

/**
 * The device warranty register's own record. A warranty outside the loaded
 * rows (a link or a reload) is looked up once the register has answered.
 */
function SnapshotRecordSheet({
  slot,
  page,
}: {
  slot: DatabaseRecordSlot<DeviceRow>
  page: WarrantyPage
}) {
  const answered = useDeviceRegisterAnswered()
  const lookup = useWarrantySnapshotLookup(slot.id, !slot.row && answered)
  return (
    <WarrantySnapshotSheet
      sheetLayout={slot.sheetLayout}
      presentation={slot.presentation}
      onBack={slot.onBack}
      warrantyId={slot.id}
      record={slot.row ?? lookup.data}
      lookup={lookup}
      onClose={slot.onClose}
      ids={slot.ids}
      onSwitch={slot.onSwitch}
      onRecordClaim={page.recordClaim}
    />
  )
}

/**
 * One register with the records the other registers own: a claim note,
 * device warranty or warranty terms stay open across a register switch,
 * and Record claim note opens from every register. Another register's
 * full page shows in place of this one.
 */
function WarrantyFrame({
  tab,
  page,
  children,
}: {
  tab: WarrantyTab
  page: WarrantyPage
  children: ReactNode
}) {
  const { search, onSearchChange, claim, policies } = page
  const claimHere = tab !== "claims"
  const snapshotHere = tab !== "devices"
  const claimLayout = useSheetLayout(CLAIM_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const snapshotLayout = useSheetLayout(SNAPSHOT_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })

  const claimId = search.claim ?? claim.addedId ?? undefined
  const loadedClaim = useLoadedClaim(claimHere ? claimId : undefined)
  const claimPageOpen = claimHere && claimLayout.fullPage && Boolean(claimId)
  function closeClaim() {
    claim.reset()
    onSearchChange({ claim: undefined })
  }
  const claimSheet = claimHere ? (
    <HeldByAddress keys={["claim"]}>
      <WarrantyClaimSheet
        sheetLayout={claimLayout}
        presentation={claimPageOpen ? "page" : "drawer"}
        onBack={closeClaim}
        claimId={claimId}
        record={
          loadedClaim ??
          (claim.saved && claim.saved.claim.id === claimId
            ? claim.saved
            : undefined)
        }
        adding={claim.adding}
        addStart={claim.addStart}
        onClose={closeClaim}
        onSwitch={(id) => onSearchChange({ claim: id })}
        onAdded={claim.added}
      />
    </HeldByAddress>
  ) : null

  const warrantyId = snapshotHere ? search.warranty : undefined
  const loadedSnapshot = useLoadedDeviceWarranty(warrantyId)
  const lookup = useWarrantySnapshotLookup(warrantyId, !loadedSnapshot)
  const snapshotPageOpen =
    snapshotHere &&
    snapshotLayout.fullPage &&
    Boolean(warrantyId) &&
    !claimPageOpen
  function closeSnapshot() {
    onSearchChange({ warranty: undefined })
  }
  const snapshotSheet = snapshotHere ? (
    <WarrantySnapshotSheet
      sheetLayout={snapshotLayout}
      presentation={snapshotPageOpen ? "page" : "drawer"}
      onBack={closeSnapshot}
      warrantyId={warrantyId}
      record={loadedSnapshot ?? lookup.data}
      lookup={lookup}
      onClose={closeSnapshot}
      onSwitch={(warranty) => onSearchChange({ warranty })}
      onRecordClaim={page.recordClaim}
    />
  ) : null

  const termPeek =
    tab !== "policies" ? (
      <WarrantyTermPeek
        termId={search.term}
        term={policies.data?.find((term) => term.id === search.term)}
        loading={policies}
        onSwitch={(term) => onSearchChange({ term })}
        onClose={() => onSearchChange({ term: undefined })}
      />
    ) : null

  return (
    // Each register mounts its own frame, so half-typed forms (Record claim
    // note, New warranty terms) do not survive a move to another one.
    <HeldByAddress keys={["tab"]}>
      <div className="flex min-w-0 flex-col gap-4">
        {claimPageOpen ? claimSheet : null}
        {snapshotPageOpen ? snapshotSheet : null}
        <div hidden={claimPageOpen || snapshotPageOpen} className="min-w-0">
          {children}
        </div>
        {claimPageOpen ? null : claimSheet}
        {snapshotPageOpen ? null : snapshotSheet}
        {termPeek}
        {page.after}
      </div>
    </HeldByAddress>
  )
}
