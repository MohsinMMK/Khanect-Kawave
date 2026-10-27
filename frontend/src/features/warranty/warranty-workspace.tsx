import { useMemo, useState } from "react"
import {
  Agreement01Icon,
  Package01Icon,
  Shield01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { AppSelect } from "@/components/app-select"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { announceHiddenColumn } from "@/components/records-table-notices"
import { StatusDot, TextCell } from "@/components/register-cells"
import {
  RegisterDisplayMenu,
  type SortDirection,
} from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { SettlingNote, SettlingRows } from "@/components/settling-rows"
import { TablePager } from "@/components/table-pager"
import {
  useCursorPages,
  useTablePageSize,
  useTablePaging,
} from "@/lib/register-state"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarChip,
} from "@/components/workspace-toolbar"
import {
  fetchWarrantyClaimPage,
  fetchWarrantyPolicies,
  fetchWarrantySnapshotPage,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import { staffLabel } from "@/lib/staff-labels"
import type { WarrantyPolicy, WarrantySnapshotPageRecord } from "@/lib/types"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { collectPages, exportColumnsFromTable } from "@/lib/export-table"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import { WarrantyClaimSheet } from "./warranty-claim-sheet"
import { WarrantyPolicySheet } from "./warranty-policy-sheet"
import {
  warrantyStatusOptions,
  warrantyTab,
  type WarrantySearch,
} from "./warranty-register-search"
import {
  CLAIM_COLUMN_IDS,
  CLAIM_LAYOUT_STORAGE_KEY,
  CLAIM_COLUMN_ORDER_STORAGE_KEY,
  CLAIM_COLUMNS_STORAGE_KEY,
  CLAIM_SORT_OPTIONS,
  DEFAULT_HIDDEN_CLAIM_COLUMNS,
  DEFAULT_HIDDEN_DEVICE_COLUMNS,
  DEFAULT_HIDDEN_POLICY_COLUMNS,
  DEFAULT_WARRANTY_TABS,
  DEVICE_COLUMN_IDS,
  DEVICE_COLUMN_ORDER_STORAGE_KEY,
  DEVICE_COLUMNS_STORAGE_KEY,
  DEVICE_SORT_OPTIONS,
  OPTIONAL_CLAIM_COLUMN_IDS,
  OPTIONAL_CLAIM_COLUMNS,
  OPTIONAL_DEVICE_COLUMN_IDS,
  OPTIONAL_DEVICE_COLUMNS,
  OPTIONAL_POLICY_COLUMN_IDS,
  OPTIONAL_POLICY_COLUMNS,
  POLICY_COLUMN_IDS,
  POLICY_COLUMN_ORDER_STORAGE_KEY,
  POLICY_COLUMNS_STORAGE_KEY,
  POLICY_SORT_OPTIONS,
  SNAPSHOT_LAYOUT_STORAGE_KEY,
  WARRANTY_TABS_STORAGE_KEY,
  WARRANTY_VIEWS,
  type ClaimColumn,
  type DeviceColumn,
  type DeviceSortKey,
  type OptionalClaimColumn,
  type OptionalDeviceColumn,
  type OptionalPolicyColumn,
  type PolicyColumn,
  type PolicySortKey,
} from "./warranty-register-views"
import { ClaimStatusDot, WarrantyStatusDot } from "./warranty-shared"
import {
  deviceLabel,
  formatDate,
  primaryDeviceLabel,
  type ClaimRecord,
  type WarrantyTab,
} from "./warranty-shared-model"
import { formatShopDay } from "@/lib/qatar"
import { RegisterEmpty } from "@/components/register-empty"
import { useWarrantySnapshotLookup } from "./warranty-snapshot-lookup"
import { WarrantySnapshotSheet } from "./warranty-snapshot-sheet"

type ClaimRow = ClaimRecord & { id: string }
type DeviceRow = WarrantySnapshotPageRecord & { id: string }

/** The register's name cell: an icon tile and the record's name. */
function NameCell({
  icon,
  label,
  accessibleLabel,
  onOpen,
}: {
  icon: typeof Package01Icon
  label: string
  accessibleLabel?: string
  onOpen?: () => void
}) {
  return (
    <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
      <IconTile size="sm" className="size-6">
        <HugeiconsIcon icon={icon} aria-hidden="true" className="size-4" />
      </IconTile>
      {onOpen ? (
        <Button
          type="button"
          variant="link"
          size="text-link"
          className="max-w-full min-w-0 shrink whitespace-nowrap"
          aria-label={accessibleLabel}
          title={label}
          onClick={onOpen}
        >
          <bdi className="min-w-0 truncate">{label}</bdi>
        </Button>
      ) : (
        <bdi className="min-w-0 truncate" title={label}>
          {label}
        </bdi>
      )}
    </span>
  )
}

function claimColumns(
  open: (row: ClaimRow) => void
): Record<ClaimColumn, RecordsTableColumn<ClaimRow>> {
  return {
    name: {
      id: "name",
      header: "Device",
      cell: (row) => (
        <NameCell
          icon={Package01Icon}
          label={primaryDeviceLabel(row.device)}
          accessibleLabel={`View ${deviceLabel(row.device)} claim — ${staffLabel(row.claim.status)}`}
          onOpen={() => open(row)}
        />
      ),
    },
    status: {
      id: "status",
      header: "Status",
      hideable: true,
      cell: (row) => <ClaimStatusDot value={row.claim.status} />,
    },
    note: {
      id: "note",
      header: "Note",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => <TextCell value={row.claim.notes} />,
    },
    warranty: {
      id: "warranty",
      header: "Warranty",
      hideOnMobile: true,
      hideable: true,
      cell: (row) =>
        row.snapshot ? <WarrantyStatusDot value={row.snapshot.status} /> : "—",
    },
    ends: {
      id: "ends",
      header: "Warranty ends",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => (row.snapshot ? formatDate(row.snapshot.ends_on) : "—"),
    },
    recorded: {
      id: "recorded",
      header: "Recorded",
      hideOnMobile: true,
      hideable: true,
      sortKey: "recorded",
      cell: (row) => formatShopDay(row.claim.created_at),
    },
    updated: {
      id: "updated",
      header: "Last changed",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => formatShopDay(row.claim.updated_at),
    },
  }
}

function deviceColumns(
  open: (row: DeviceRow) => void
): Record<DeviceColumn, RecordsTableColumn<DeviceRow>> {
  return {
    name: {
      id: "name",
      header: "Device",
      cell: (row) => (
        <NameCell
          icon={SmartPhone01Icon}
          label={primaryDeviceLabel(row.device)}
          accessibleLabel={`View ${deviceLabel(row.device)} warranty`}
          onOpen={() => open(row)}
        />
      ),
    },
    status: {
      id: "status",
      header: "Warranty",
      hideable: true,
      cell: (row) => <WarrantyStatusDot value={row.snapshot.status} />,
    },
    starts: {
      id: "starts",
      header: "Starts",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => formatDate(row.snapshot.starts_on),
    },
    ends: {
      id: "ends",
      header: "Ends",
      hideOnMobile: true,
      hideable: true,
      sortKey: "ends",
      cell: (row) => formatDate(row.snapshot.ends_on),
    },
    coverage: {
      id: "coverage",
      header: "Coverage",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => (
        <TextCell
          value={row.snapshot.coverage_text.trim() || "No saved coverage text"}
        />
      ),
    },
    sale: {
      id: "sale",
      header: "Sale",
      hideOnMobile: true,
      hideable: true,
      cell: (row) =>
        row.snapshot.sale_document_id ? (
          <Button
            variant="link"
            size="text-link"
            nativeButton={false}
            render={
              <Link
                to="/documents/$documentId"
                params={{ documentId: row.snapshot.sale_document_id }}
              />
            }
          >
            View sale
          </Button>
        ) : (
          "—"
        ),
    },
  }
}

function policyColumns(): Record<
  PolicyColumn,
  RecordsTableColumn<WarrantyPolicy>
> {
  return {
    name: {
      id: "name",
      header: "Name",
      sortKey: "name",
      cell: (policy) => <NameCell icon={Agreement01Icon} label={policy.name} />,
    },
    status: {
      id: "status",
      header: "Status",
      hideable: true,
      cell: (policy) => (
        <StatusDot tone={policy.is_active ? "success" : "muted"}>
          {policy.is_active ? "Active" : "Inactive"}
        </StatusDot>
      ),
    },
    duration: {
      id: "duration",
      header: "Duration",
      hideOnMobile: true,
      hideable: true,
      sortKey: "duration",
      cell: (policy) =>
        policy.duration_days === null
          ? "No fixed duration"
          : `${policy.duration_days} days`,
    },
    coverage: {
      id: "coverage",
      header: "Coverage",
      hideOnMobile: true,
      hideable: true,
      cell: (policy) => (
        <TextCell
          value={policy.coverage_text.trim() || "No coverage text recorded"}
        />
      ),
    },
  }
}

/** The device warranties in the order the table shows them. */
function orderDevices(
  deviceRows: DeviceRow[],
  deviceSort: { key: string; direction: "asc" | "desc" }
): DeviceRow[] {
  if (deviceSort.key === "ends") {
    const rows = [...deviceRows].sort(compareEnds)
    return deviceSort.direction === "asc" ? rows : rows.reverse()
  }
  return deviceSort.direction === "desc"
    ? deviceRows
    : [...deviceRows].reverse()
}

function compareEnds(left: DeviceRow, right: DeviceRow): number {
  const a = left.snapshot.ends_on
  const b = right.snapshot.ends_on
  if (a === b) return 0
  if (!a) return 1
  if (!b) return -1
  return a < b ? -1 : 1
}

export function WarrantyWorkspace({
  search,
  onSearchChange,
  onSearchPush,
}: {
  /** The page's URL state: view, search, status and the open record. */
  search: WarrantySearch
  onSearchChange: (patch: Partial<WarrantySearch>) => void
  /** The same change as a new history entry (a record's full page). */
  onSearchPush?: (patch: Partial<WarrantySearch>) => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const activeTab = warrantyTab(search)
  const tabs = useRegisterTabs(
    WARRANTY_TABS_STORAGE_KEY,
    WARRANTY_VIEWS,
    DEFAULT_WARRANTY_TABS
  )
  // The box shows typing at once; the URL (and the server search) follow.
  const [searchText, setSearchText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const settledSearch = (search.q ?? "").trim()
  const status = search.status ?? "all"
  const setStatus = (next: string) =>
    onSearchChange({ status: next === "all" ? undefined : next })
  const [policyOpen, setPolicyOpen] = useState(false)

  const claimId = search.claim
  const setClaimId = (next: string | undefined) =>
    onSearchChange({ claim: next })
  // Record claim note opens the claim sheet on its add form. A saved claim
  // shows from its id at once while the address catches up, so the sheet
  // turns into the claim without closing.
  const [adding, setAdding] = useState(false)
  const [addStart, setAddStart] = useState<WarrantySnapshotPageRecord | null>(
    null
  )
  const [addedId, setAddedId] = useState<string | null>(null)
  if (addedId && claimId === addedId) setAddedId(null)
  const [savedRecord, setSavedRecord] = useState<ClaimRecord | null>(null)
  const sheetClaimId = claimId ?? addedId ?? undefined
  // A claim note opens as a drawer or a full page, the viewer's choice;
  // phones offer both, like customers. The page fills the workspace in
  // place of the register.
  const claimLayout = useSheetLayout(CLAIM_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const claimPage = useInPlaceRecordPage(claimId)
  const claimPageOpen = claimLayout.fullPage && Boolean(sheetClaimId)
  // A device warranty opens the same way from its id in the URL; the row
  // clicked is held so it shows at once while the register refetches.
  const warrantyId = search.warranty
  const [openedSnapshot, setOpenedSnapshot] =
    useState<WarrantySnapshotPageRecord | null>(null)
  const snapshotLayout = useSheetLayout(SNAPSHOT_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const snapshotPage = useInPlaceRecordPage(warrantyId)
  const snapshotPageOpen =
    snapshotLayout.fullPage && Boolean(warrantyId) && !claimPageOpen
  const pageOpen = claimPageOpen || snapshotPageOpen

  const [claimDirection, setClaimDirection] = useState<SortDirection>("desc")
  const [deviceSort, setDeviceSort] = useState<{
    key: DeviceSortKey
    direction: SortDirection
  }>({ key: "added", direction: "desc" })
  const [policySort, setPolicySort] = useState<{
    key: PolicySortKey
    direction: SortDirection
  }>({ key: "name", direction: "asc" })

  const claimHidden = useStoredHiddenColumns(
    CLAIM_COLUMNS_STORAGE_KEY,
    OPTIONAL_CLAIM_COLUMN_IDS,
    DEFAULT_HIDDEN_CLAIM_COLUMNS
  )
  const claimOrder = useStoredColumnOrder(
    CLAIM_COLUMN_ORDER_STORAGE_KEY,
    CLAIM_COLUMN_IDS
  )
  const deviceHidden = useStoredHiddenColumns(
    DEVICE_COLUMNS_STORAGE_KEY,
    OPTIONAL_DEVICE_COLUMN_IDS,
    DEFAULT_HIDDEN_DEVICE_COLUMNS
  )
  const deviceOrder = useStoredColumnOrder(
    DEVICE_COLUMN_ORDER_STORAGE_KEY,
    DEVICE_COLUMN_IDS
  )
  const policyHidden = useStoredHiddenColumns(
    POLICY_COLUMNS_STORAGE_KEY,
    OPTIONAL_POLICY_COLUMN_IDS,
    DEFAULT_HIDDEN_POLICY_COLUMNS
  )
  const policyOrder = useStoredColumnOrder(
    POLICY_COLUMN_ORDER_STORAGE_KEY,
    POLICY_COLUMN_IDS
  )

  const policies = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
  })
  const claimFilter = `${settledSearch}|${status}`
  const claimSize = useTablePageSize("kawave.warranty-claims.page-size")
  const { area: claimSizeArea } = claimSize
  const {
    query: claims,
    error: claimsError,
    rows: claimRows,
    settling: claimsPlaceholder,
    pager: claimPager,
  } = useCursorPages<ClaimRow>({
    queryKey: keys.claimPages(claimFilter),
    size: claimSize,
    enabled: activeTab === "claims",
    label: "Claim note pages",
    fetchPage: (cursor, limit, signal) =>
      fetchWarrantyClaimPage(
        {
          search: settledSearch || undefined,
          status: status === "all" ? undefined : status,
          cursor,
          limit,
        },
        signal
      ).then((page) => ({
        ...page,
        rows: page.items.map((record) => ({ ...record, id: record.claim.id })),
      })),
  })
  const deviceSize = useTablePageSize("kawave.device-warranties.page-size")
  const { area: deviceSizeArea } = deviceSize
  const {
    query: warrantyPages,
    error: warrantyPagesError,
    rows: deviceRows,
    settling: devicesPlaceholder,
    pager: devicePager,
  } = useCursorPages<DeviceRow>({
    queryKey: keys.warrantyPages({
      scope: "devices",
      search: settledSearch,
      status,
    }),
    size: deviceSize,
    enabled: activeTab === "devices",
    label: "Device warranty pages",
    fetchPage: (cursor, limit, signal) =>
      fetchWarrantySnapshotPage(
        {
          search: settledSearch || undefined,
          status: status === "all" ? undefined : status,
          cursor,
          limit,
        },
        signal
      ).then((page) => ({
        ...page,
        rows: page.items.map((record) => ({
          ...record,
          id: record.snapshot.id,
        })),
      })),
  })
  // The server finds matching claims and lists them newest first; Oldest
  // first turns the loaded rows.
  const visibleClaims = useMemo(
    () => (claimDirection === "asc" ? [...claimRows].reverse() : claimRows),
    [claimRows, claimDirection]
  )
  const sortedDevices = useMemo(
    () => orderDevices(deviceRows, deviceSort),
    [deviceRows, deviceSort]
  )
  const visiblePolicies = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase()
    const rows = (policies.data ?? []).filter(
      (policy) =>
        (status === "all" ||
          (status === "active" && policy.is_active) ||
          (status === "inactive" && !policy.is_active)) &&
        [
          policy.name,
          policy.coverage_text,
          policy.duration_days,
          policy.is_active ? "active" : "inactive",
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)
    )
    const sign = policySort.direction === "asc" ? 1 : -1
    return rows.sort((left, right) =>
      policySort.key === "name"
        ? sign * left.name.localeCompare(right.name)
        : sign *
          ((left.duration_days ?? Number.POSITIVE_INFINITY) -
            (right.duration_days ?? Number.POSITIVE_INFINITY) || 0)
    )
  }, [policies.data, searchText, status, policySort])

  const policyPaging = useTablePaging({
    rows: visiblePolicies,
    storageKey: "kawave.warranty-terms",
    resetKey: `${searchText}|${status}`,
  })
  const { area: policyPagingArea } = policyPaging

  const snapshotRecord =
    deviceRows.find((row) => row.id === warrantyId) ??
    (openedSnapshot?.snapshot.id === warrantyId ? openedSnapshot : undefined)
  // A warranty outside the loaded rows (a link or a reload) is looked up
  // once the device register has answered, or at once from another view.
  const snapshotLookup = useWarrantySnapshotLookup(
    warrantyId,
    !snapshotRecord && !(activeTab === "devices" && warrantyPages.isPending)
  )
  const shownSnapshot = snapshotRecord ?? snapshotLookup.data

  const sheetRecord =
    claimRows.find((row) => row.id === sheetClaimId) ??
    (savedRecord && savedRecord.claim.id === sheetClaimId
      ? savedRecord
      : undefined)

  const openClaim = (row: ClaimRow) => {
    setAdding(false)
    // A full page gets its own history entry, so its Back returns here.
    if (claimLayout.fullPage && onSearchPush) {
      claimPage.opened(row.id)
      onSearchPush({ claim: row.id })
    } else setClaimId(row.id)
  }
  const openSnapshot = (row: WarrantySnapshotPageRecord) => {
    setOpenedSnapshot(row)
    // A full page gets its own history entry, so its Back returns here.
    if (snapshotLayout.fullPage && onSearchPush) {
      snapshotPage.opened(row.snapshot.id)
      onSearchPush({ warranty: row.snapshot.id })
    } else onSearchChange({ warranty: row.snapshot.id })
  }
  const closeSnapshot = () => onSearchChange({ warranty: undefined })
  const claimShownIds = useMemo(
    () =>
      claimOrder.order.filter(
        (id) => !claimHidden.hidden.includes(id as OptionalClaimColumn)
      ),
    [claimOrder.order, claimHidden.hidden]
  )
  const deviceShownIds = useMemo(
    () =>
      deviceOrder.order.filter(
        (id) => !deviceHidden.hidden.includes(id as OptionalDeviceColumn)
      ),
    [deviceOrder.order, deviceHidden.hidden]
  )
  const policyShownIds = useMemo(
    () =>
      policyOrder.order.filter(
        (id) => !policyHidden.hidden.includes(id as OptionalPolicyColumn)
      ),
    [policyOrder.order, policyHidden.hidden]
  )
  const claimTableColumns = claimShownIds.map(
    (id) => claimColumns(openClaim)[id]
  )
  const deviceTableColumns = deviceShownIds.map(
    (id) => deviceColumns(openSnapshot)[id]
  )
  const policyTableColumns = policyShownIds.map((id) => policyColumns()[id])

  // Download takes the open tab: claim notes and device warranties page
  // through the server with the screen's filters, terms are already loaded.
  const claimDownload = useRegisterDownload({
    name: "Claim notes",
    columns: exportColumnsFromTable(claimTableColumns),
    load: async (limit) => {
      const collected = await collectPages<ClaimRow, string>({
        limit,
        fetchPage: async (cursor, pageSize) => {
          const page = await fetchWarrantyClaimPage({
            search: settledSearch || undefined,
            status: status === "all" ? undefined : status,
            cursor: cursor ?? undefined,
            limit: pageSize,
          })
          return {
            rows: page.items.map((record) => ({
              ...record,
              id: record.claim.id,
            })),
            next: page.next_cursor,
          }
        },
      })
      return claimDirection === "asc"
        ? { ...collected, rows: collected.rows.reverse() }
        : collected
    },
  })
  const deviceDownload = useRegisterDownload({
    name: "Device warranties",
    columns: exportColumnsFromTable(deviceTableColumns),
    load: async (limit) => {
      const collected = await collectPages<DeviceRow, string>({
        limit,
        fetchPage: async (cursor, pageSize) => {
          const page = await fetchWarrantySnapshotPage({
            search: settledSearch || undefined,
            status: status === "all" ? undefined : status,
            cursor: cursor ?? undefined,
            limit: pageSize,
          })
          return {
            rows: page.items.map((record) => ({
              ...record,
              id: record.snapshot.id,
            })),
            next: page.next_cursor,
          }
        },
      })
      return { ...collected, rows: orderDevices(collected.rows, deviceSort) }
    },
  })
  const policyDownload = useRegisterDownload({
    name: "Warranty terms",
    columns: exportColumnsFromTable(policyTableColumns),
    rows: visiblePolicies,
  })
  const download =
    activeTab === "claims"
      ? claimDownload
      : activeTab === "devices"
        ? deviceDownload
        : policyDownload

  const claimColumnMenu: RecordsTableColumnMenu = {
    onSort: (_key, next) => setClaimDirection(next ?? "desc"),
    onMove: (id, offset) =>
      claimOrder.move(id as ClaimColumn, offset, claimShownIds),
    onHide: (id) => {
      const column = id as OptionalClaimColumn
      claimHidden.toggle(column, false)
      announceHiddenColumn(
        OPTIONAL_CLAIM_COLUMNS.find((item) => item.id === column)?.label ??
          "Column",
        () => claimHidden.toggle(column, true)
      )
    },
  }
  const deviceColumnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setDeviceSort(
        next
          ? { key: key as DeviceSortKey, direction: next }
          : { key: "added", direction: "desc" }
      ),
    onMove: (id, offset) =>
      deviceOrder.move(id as DeviceColumn, offset, deviceShownIds),
    onHide: (id) => {
      const column = id as OptionalDeviceColumn
      deviceHidden.toggle(column, false)
      announceHiddenColumn(
        OPTIONAL_DEVICE_COLUMNS.find((item) => item.id === column)?.label ??
          "Column",
        () => deviceHidden.toggle(column, true)
      )
    },
  }
  const policyColumnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setPolicySort(
        next
          ? { key: key as PolicySortKey, direction: next }
          : { key: "name", direction: "asc" }
      ),
    onMove: (id, offset) =>
      policyOrder.move(id as PolicyColumn, offset, policyShownIds),
    onHide: (id) => {
      const column = id as OptionalPolicyColumn
      policyHidden.toggle(column, false)
      announceHiddenColumn(
        OPTIONAL_POLICY_COLUMNS.find((item) => item.id === column)?.label ??
          "Column",
        () => policyHidden.toggle(column, true)
      )
    },
  }

  const searchConfig =
    activeTab === "claims"
      ? {
          id: "claim-search",
          label: "Search claim notes",
          placeholder: "Search IMEI, serial, brand, note or status…",
        }
      : activeTab === "devices"
        ? {
            id: "device-warranty-search",
            label: "Search device warranties",
            placeholder: "Search IMEI, serial, brand or coverage…",
          }
        : {
            id: "policy-search",
            label: "Search warranty terms",
            placeholder: "Search name, coverage or status…",
          }
  const statusOptions = warrantyStatusOptions(activeTab)
  const statusLabel =
    activeTab === "claims"
      ? "Filter claim status"
      : activeTab === "devices"
        ? "Filter device warranty status"
        : "Filter warranty terms status"
  const clearFilters = () => {
    setSearchText("")
    onSearchChange({ q: undefined, status: undefined })
  }
  // Each view starts with its own search and status, so both clear.
  const openTab = (next: WarrantyTab) => {
    setSearchText("")
    onSearchChange({
      tab: next === "claims" ? undefined : next,
      q: undefined,
      status: undefined,
    })
  }
  const chips: WorkspaceToolbarChip[] =
    status !== "all"
      ? [
          {
            key: "status",
            kind: "Status",
            label:
              statusOptions.find((option) => option.value === status)?.label ??
              status,
            clearLabel: "Clear status filter",
            onClear: () => setStatus("all"),
          },
        ]
      : []

  const displayMenu =
    activeTab === "claims" ? (
      <RegisterDisplayMenu<"recorded", OptionalClaimColumn>
        sortKey="recorded"
        direction={claimDirection}
        options={CLAIM_SORT_OPTIONS}
        onSortChange={(_key, next) => setClaimDirection(next)}
        columns={OPTIONAL_CLAIM_COLUMNS}
        hiddenColumns={claimHidden.hidden}
        onToggleColumn={claimHidden.toggle}
      />
    ) : activeTab === "devices" ? (
      <RegisterDisplayMenu<DeviceSortKey, OptionalDeviceColumn>
        sortKey={deviceSort.key}
        direction={deviceSort.direction}
        options={DEVICE_SORT_OPTIONS}
        onSortChange={(key, direction) => setDeviceSort({ key, direction })}
        columns={OPTIONAL_DEVICE_COLUMNS}
        hiddenColumns={deviceHidden.hidden}
        onToggleColumn={deviceHidden.toggle}
      />
    ) : (
      <RegisterDisplayMenu<PolicySortKey, OptionalPolicyColumn>
        sortKey={policySort.key}
        direction={policySort.direction}
        options={POLICY_SORT_OPTIONS}
        onSortChange={(key, direction) => setPolicySort({ key, direction })}
        columns={OPTIONAL_POLICY_COLUMNS}
        hiddenColumns={policyHidden.hidden}
        onToggleColumn={policyHidden.toggle}
      />
    )

  // Typed text not yet sent, or rows still from the last search: the rows
  // stay on screen, busy and dimmed, so they are not read as matches.
  const typing = searchText.trim() !== settledSearch
  const claimsSettling = typing || claimsPlaceholder
  const claimsFiltered = settledSearch !== "" || status !== "all"
  const devicesSettling = typing || devicesPlaceholder
  const devicesFiltered = settledSearch !== "" || status !== "all"
  const policyList = policies.data ?? []

  function closeClaim() {
    setAdding(false)
    setAddedId(null)
    setSavedRecord(null)
    setClaimId(undefined)
  }
  const claimSheet = (
    <WarrantyClaimSheet
      sheetLayout={claimLayout}
      presentation={claimPageOpen ? "page" : "drawer"}
      onBack={() => claimPage.back(closeClaim)}
      claimId={sheetClaimId}
      record={sheetRecord}
      adding={adding}
      addStart={addStart}
      onClose={closeClaim}
      onAdded={(record) => {
        // The add hook already said "Claim note saved."; show the claim.
        setAdding(false)
        setAddStart(null)
        setSavedRecord(record)
        setAddedId(record.claim.id)
        // Show the new claim in an unfiltered Claim notes view.
        setSearchText("")
        onSearchChange({
          tab: undefined,
          q: undefined,
          status: undefined,
          claim: record.claim.id,
        })
      }}
    />
  )

  const snapshotSheet = (
    <WarrantySnapshotSheet
      sheetLayout={snapshotLayout}
      presentation={snapshotPageOpen ? "page" : "drawer"}
      onBack={() => snapshotPage.back(closeSnapshot)}
      warrantyId={warrantyId}
      record={shownSnapshot}
      lookup={snapshotLookup}
      onClose={closeSnapshot}
      onRecordClaim={(record) => {
        setAddStart(record)
        onSearchChange({ warranty: undefined, claim: undefined })
        setAdding(true)
      }}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {claimPageOpen ? claimSheet : null}
      {snapshotPageOpen ? snapshotSheet : null}
      <Tabs
        hidden={pageOpen}
        value={activeTab}
        onValueChange={(value) => openTab(value as WarrantyTab)}
      >
        <WorkspaceToolbar
          title="Warranties"
          titleIcon={Shield01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Warranty views"
              views={WARRANTY_VIEWS}
              tabs={tabs.tabs}
              active={activeTab}
              onOpen={openTab}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: searchConfig.id,
            label: searchConfig.label,
            placeholder: searchConfig.placeholder,
            shortPlaceholder: "Search",
            value: searchText,
            onValueChange: setSearchText,
          }}
          actions={displayMenu}
          filters={{
            appliedCount: status !== "all" ? 1 : 0,
            onClear: () => setStatus("all"),
            children: (
              <Field key={activeTab}>
                <FieldLabel htmlFor={`${activeTab}-status`}>
                  {statusLabel}
                </FieldLabel>
                <AppSelect
                  id={`${activeTab}-status`}
                  value={status}
                  onChange={setStatus}
                  placeholder="Status"
                  options={[{ value: "all", label: "All" }, ...statusOptions]}
                />
              </Field>
            ),
          }}
          chips={chips}
          moreLabel="More warranty actions"
          moreActions={[
            download,
            ...(books
              ? [
                  {
                    label: "New warranty terms",
                    onSelect: () => setPolicyOpen(true),
                  },
                ]
              : []),
          ]}
          primaryAction={{
            label: "Record claim note",
            shortLabel: "New",
            onClick: () => {
              setAddStart(null)
              setClaimId(undefined)
              setAdding(true)
            },
          }}
        />
        {activeTab === "claims" ? (
          <section
            ref={claimSizeArea}
            aria-label="Claim notes"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={claims.isPending}
              error={claimsError}
              onRetry={() => void claims.refetch()}
              isRetrying={claims.isFetching}
              errorTitle="Could not load claim notes"
              recovery="Claim notes or their saved device context could not be loaded. Try again."
            >
              {claimsSettling ? (
                <SettlingNote>Searching claim notes…</SettlingNote>
              ) : null}
              {visibleClaims.length ? (
                <SettlingRows settling={claimsSettling}>
                  <RecordsTable
                    density="register"
                    rows={visibleClaims}
                    columns={claimTableColumns}
                    caption="Claim notes"
                    onRowClick={openClaim}
                    selectedRowId={sheetClaimId}
                    sort={{ key: "recorded", direction: claimDirection }}
                    columnMenu={claimColumnMenu}
                    columnFit
                    pinFirstColumn
                    pager={<TablePager {...claimPager} />}
                  />
                </SettlingRows>
              ) : claimsSettling ? null : (
                <RegisterEmpty
                  icon={Shield01Icon}
                  filtered={claimsFiltered}
                  onClearFilters={clearFilters}
                  title={
                    claimsFiltered
                      ? "No matching claim notes"
                      : "No claim notes yet"
                  }
                  description={
                    claimsFiltered
                      ? "Clear the search or change the status filter."
                      : undefined
                  }
                />
              )}
            </QueryGate>
          </section>
        ) : null}
        {activeTab === "devices" ? (
          <section
            ref={deviceSizeArea}
            aria-label="Device warranties"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={warrantyPages.isPending}
              error={warrantyPagesError}
              onRetry={() => void warrantyPages.refetch()}
              isRetrying={warrantyPages.isFetching}
              errorTitle="Could not load device warranties"
              recovery="Device warranties or IMEI and serial numbers could not be loaded. Try again."
            >
              {devicesSettling ? (
                <SettlingNote>Searching device warranties…</SettlingNote>
              ) : null}
              {sortedDevices.length ? (
                <SettlingRows settling={devicesSettling}>
                  <RecordsTable
                    density="register"
                    rows={sortedDevices}
                    columns={deviceTableColumns}
                    caption="Device warranties"
                    onRowClick={openSnapshot}
                    selectedRowId={warrantyId}
                    sort={deviceSort}
                    columnMenu={deviceColumnMenu}
                    columnFit
                    pinFirstColumn
                    pager={<TablePager {...devicePager} />}
                  />
                </SettlingRows>
              ) : devicesSettling ? null : (
                <RegisterEmpty
                  icon={Shield01Icon}
                  filtered={devicesFiltered}
                  onClearFilters={clearFilters}
                  title={
                    devicesFiltered
                      ? "No matching device warranties"
                      : "No device warranties"
                  }
                  description={
                    devicesFiltered
                      ? "Clear the search or change the status filter."
                      : undefined
                  }
                />
              )}
            </QueryGate>
          </section>
        ) : null}
        {activeTab === "policies" ? (
          <section
            ref={policyPagingArea}
            aria-label="Warranty terms"
            className="flex min-w-0 flex-col gap-4 pt-4"
          >
            <QueryGate
              isPending={policies.isPending}
              error={policies.error}
              onRetry={() => void policies.refetch()}
              isRetrying={policies.isFetching}
              errorTitle="Could not load warranty terms"
              recovery="Warranty terms could not be loaded. Try again."
            >
              {visiblePolicies.length ? (
                // Rows do not open: terms have no edit API, only add.
                <RecordsTable
                  density="register"
                  rows={policyPaging.rows}
                  columns={policyTableColumns}
                  caption="Warranty terms"
                  sort={policySort}
                  columnMenu={policyColumnMenu}
                  columnFit
                  pinFirstColumn
                  pager={<TablePager {...policyPaging.pager} />}
                />
              ) : (
                <RegisterEmpty
                  icon={Shield01Icon}
                  filtered={policyList.length > 0}
                  onClearFilters={clearFilters}
                  readOnly={!books}
                  title={
                    policyList.length
                      ? "No matching warranty terms"
                      : "No warranty terms yet"
                  }
                  description={
                    policyList.length
                      ? "Clear the search or change the status filter."
                      : books
                        ? undefined
                        : "Only the owner or accountant can add them."
                  }
                />
              )}
            </QueryGate>
          </section>
        ) : null}
      </Tabs>
      {claimPageOpen ? null : claimSheet}
      {snapshotPageOpen ? null : snapshotSheet}
      {books ? (
        <WarrantyPolicySheet open={policyOpen} onOpenChange={setPolicyOpen} />
      ) : null}
    </div>
  )
}
