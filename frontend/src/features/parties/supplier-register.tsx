import { pageSearchPatch } from "@/lib/route-search"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  Archive02Icon,
  DeliveryTruck01Icon,
  LeftToRightListBulletIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { announceHiddenColumn } from "@/components/records-table-notices"
import { ContactListCell, TextCell } from "@/components/register-cells"
import {
  RegisterDisplayMenu,
  type RegisterColumnOption,
  type RegisterSortOption,
} from "@/components/register-display-menu"
import {
  RegisterViewTabs,
  type RegisterViewDefinition,
} from "@/components/register-view-tabs"
import { RegisterList } from "@/components/register-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/components/register-empty"
import { useAuth } from "@/lib/auth"
import { partyEntityType } from "@/lib/party-profile"
import { can } from "@/lib/permissions"
import { formatPhone } from "@/lib/phone-number"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import type { Party } from "@/lib/types"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import { PartyAvatar } from "./party-avatar"
import { mapLinkLabel } from "./party-contact-links"
import { PartyImportSheet } from "./party-import-sheet"
import {
  collectSupplierRows,
  type SupplierRegisterQuery,
  useSupplierRegisterPage,
} from "./supplier-register-query"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { contactList, exportColumnsFromTable } from "@/lib/export-table"
import {
  entityTypeLabel,
  SUPPLIER_LAYOUT_STORAGE_KEY,
} from "./party-sheet-model"
import { SupplierSideSheet } from "./supplier-side-sheet"
import {
  type SupplierView,
  SUPPLIER_TYPES,
  type SupplierSortKey,
  type SupplierSort,
  DEFAULT_SUPPLIER_SORT,
  type SuppliersSearch,
} from "./supplier-search"
import { splitSort, useTablePageSize } from "@/lib/register-state"

/* ------------------------------------------------------------------------ */
/* Views, sort and columns                                                   */
/* ------------------------------------------------------------------------ */

const SUPPLIER_VIEWS: readonly RegisterViewDefinition<SupplierView>[] = [
  {
    value: "list",
    label: "List",
    description: "Every active supplier in a table",
    icon: LeftToRightListBulletIcon,
  },
  {
    value: "archived",
    label: "Archived",
    description: "Suppliers taken off the lists",
    icon: Archive02Icon,
  },
]

const DEFAULT_SUPPLIER_TABS: readonly SupplierView[] = ["list", "archived"]

const SUPPLIER_SORT_OPTIONS: readonly RegisterSortOption<SupplierSortKey>[] = [
  {
    key: "name",
    label: "Name",
    directions: ["A to Z", "Z to A"],
    initial: "asc",
  },
  {
    key: "added",
    label: "Added",
    directions: ["Oldest first", "Newest first"],
    initial: "desc",
  },
]

const SUPPLIER_COLUMN_IDS = [
  "name",
  "type",
  "phone",
  "email",
  "legal",
  "contact",
  "role",
  "contactPhone",
  "contactEmail",
  "location",
  "address",
  "about",
  "terms",
  "added",
] as const

type SupplierColumn = (typeof SUPPLIER_COLUMN_IDS)[number]
type OptionalSupplierColumn = Exclude<SupplierColumn, "name">

const OPTIONAL_SUPPLIER_COLUMNS: readonly RegisterColumnOption<OptionalSupplierColumn>[] =
  [
    { id: "type", label: "Type" },
    { id: "phone", label: "Mobile" },
    { id: "email", label: "Email" },
    { id: "legal", label: "Legal name" },
    { id: "contact", label: "Contact person" },
    { id: "role", label: "Job title" },
    { id: "contactPhone", label: "Contact mobile" },
    { id: "contactEmail", label: "Contact email" },
    { id: "location", label: "Location" },
    { id: "address", label: "Address" },
    { id: "about", label: "About" },
    { id: "terms", label: "Pay within" },
    { id: "added", label: "Added" },
  ]

const OPTIONAL_SUPPLIER_COLUMN_IDS = OPTIONAL_SUPPLIER_COLUMNS.map(
  (column) => column.id
)

const DEFAULT_HIDDEN_SUPPLIER_COLUMNS: readonly OptionalSupplierColumn[] = []

const TABS_STORAGE_KEY = "kawave.suppliers.tabs"
const COLUMNS_STORAGE_KEY = "kawave.suppliers.hidden-columns"
const COLUMN_ORDER_STORAGE_KEY = "kawave.suppliers.column-order"
const PAGE_SIZE_STORAGE_KEY = "kawave.suppliers.page-size"

/** The supplier's Type, worded as on the supplier sheet. */
function typeLabel(party: Party): string {
  return entityTypeLabel(partyEntityType(party))
}

const TYPE_OPTIONS = SUPPLIER_TYPES.map((type) => ({
  value: type,
  label: type === "company" ? "Company" : "Person",
}))

function termsText(days: number | null | undefined): string {
  if (days === null || days === undefined) return "—"
  return days === 0 ? "Due immediately" : `${days} days`
}

/* ------------------------------------------------------------------------ */
/* Page                                                                      */
/* ------------------------------------------------------------------------ */

/**
 * `/suppliers`: the supplier register, laid out like Customers: List and
 * Archived views, search, a type filter, sort and columns, and a supplier
 * sheet over the list (`supplier=<id>`) that also holds the add form. The
 * server filters, orders and pages the list; it has no money columns.
 */
export function SuppliersPage({
  search,
  onSearchChange,
}: {
  search: SuppliersSearch
  /** Writes changed register state to the URL, replacing history. */
  onSearchChange: (patch: Partial<SuppliersSearch>) => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  // Adding follows the per-person contacts permission (import stays with
  // the books roles).
  const canAdd = can(user, "party_write")
  const canImport = books && canAdd
  const queryClient = useQueryClient()
  const view: SupplierView = search.view ?? "list"
  const archived = view === "archived"
  const tabs = useRegisterTabs(
    TABS_STORAGE_KEY,
    SUPPLIER_VIEWS,
    DEFAULT_SUPPLIER_TABS
  )
  const columnsState = useStoredHiddenColumns(
    COLUMNS_STORAGE_KEY,
    OPTIONAL_SUPPLIER_COLUMN_IDS,
    DEFAULT_HIDDEN_SUPPLIER_COLUMNS
  )
  const columnOrder = useStoredColumnOrder(
    COLUMN_ORDER_STORAGE_KEY,
    SUPPLIER_COLUMN_IDS
  )
  const [importOpen, setImportOpen] = useState(false)
  // Add supplier opens the supplier sheet on its add form. A saved supplier
  // is shown from its id at once, while the address catches up, so the
  // sheet turns into the profile without closing.
  const [adding, setAdding] = useState(false)
  const [addedId, setAddedId] = useState<string | null>(null)
  if (addedId && search.supplier === addedId) setAddedId(null)
  // The section menu's Add supplier arrives as `create`: open the add form
  // and drop it from the URL. The URL writer changes identity each render.
  const searchChangeRef = useRef(onSearchChange)
  useEffect(() => {
    searchChangeRef.current = onSearchChange
  })
  const createRequested = canAdd && search.create === true
  useEffect(() => {
    if (!createRequested) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setAddedId(null)
      setAdding(true)
      searchChangeRef.current({ create: undefined, supplier: undefined })
    })
    return () => {
      active = false
    }
  }, [createRequested])
  const [text, setText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const sort = search.sort ?? DEFAULT_SUPPLIER_SORT
  const { key: sortKey, direction } = splitSort(sort)
  const query: SupplierRegisterQuery = {
    archived,
    settledSearch: (search.q ?? "").trim(),
    type: search.type,
    sort,
  }
  const filtered = Boolean(query.settledSearch || search.type)

  // The register row the list handed over, so the sheet shows it at once.
  const [openedRow, setOpenedRow] = useState<Party>()
  const sheetRow =
    openedRow && openedRow.id === search.supplier ? openedRow : undefined
  // With the Full page layout a row opens the supplier's page as a new
  // step, so Back returns to this register as it was left.
  const navigate = useNavigate()
  const sheetLayout = useSheetLayout(SUPPLIER_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const { fullPage } = sheetLayout
  const openRow = useCallback(
    (row: Party) => {
      if (fullPage) {
        void navigate({
          to: "/suppliers/$supplierId",
          params: { supplierId: row.id },
        })
        return
      }
      setOpenedRow(row)
      onSearchChange({ supplier: row.id })
    },
    [fullPage, navigate, onSearchChange]
  )

  function openView(next: SupplierView) {
    onSearchChange({ view: next === "list" ? undefined : next })
  }

  function setSort(next: SupplierSort) {
    onSearchChange({ sort: next === DEFAULT_SUPPLIER_SORT ? undefined : next })
  }

  function clearFilters() {
    setText("")
    onSearchChange({ q: undefined, type: undefined })
  }

  function openAdd() {
    setAddedId(null)
    setAdding(true)
    if (search.supplier) onSearchChange({ supplier: undefined })
  }

  const chips = search.type
    ? [
        {
          key: "type",
          kind: "Type",
          label: search.type === "company" ? "Company" : "Person",
          clearLabel: "Clear type filter",
          onClear: () => onSearchChange({ type: undefined }),
        },
      ]
    : []

  const { hidden, toggle: toggleColumn } = columnsState
  const { order, move: moveColumn } = columnOrder
  // Payment terms are a books setting, so only the books roles see them.
  const shownIds = useMemo(
    () =>
      order.filter(
        (id) =>
          !hidden.includes(id as OptionalSupplierColumn) &&
          (books || id !== "terms")
      ),
    [order, hidden, books]
  )
  const columns = useMemo(() => {
    const byId = supplierColumns(openRow)
    return shownIds.map((id) => byId[id])
  }, [openRow, shownIds])
  const columnOptions = useMemo(
    () =>
      OPTIONAL_SUPPLIER_COLUMNS.filter(
        (column) => books || column.id !== "terms"
      ),
    [books]
  )
  const exportColumns = useMemo(
    () => exportColumnsFromTable(columns),
    [columns]
  )
  const download = useRegisterDownload({
    name: archived ? "Archived suppliers" : "Suppliers",
    columns: exportColumns,
    load: (limit) => collectSupplierRows(query, limit),
  })
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setSort(
        next
          ? (`${key as SupplierSortKey}_${next}` as SupplierSort)
          : DEFAULT_SUPPLIER_SORT
      ),
    onMove: (id, offset) => moveColumn(id as SupplierColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalSupplierColumn
      toggleColumn(column, false)
      announceHiddenColumn(
        OPTIONAL_SUPPLIER_COLUMNS.find((item) => item.id === column)?.label ??
          "Column",
        () => toggleColumn(column, true)
      )
    },
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Tabs
        value={view}
        onValueChange={(value) => openView(value as SupplierView)}
      >
        <WorkspaceToolbar
          title="Suppliers"
          titleIcon={DeliveryTruck01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Supplier views"
              views={SUPPLIER_VIEWS}
              tabs={tabs.tabs}
              active={view}
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "supplier-search",
            label: "Search suppliers",
            placeholder: "Find name, contact, phone or email",
            shortPlaceholder: "Search",
            value: text,
            onValueChange: setText,
          }}
          actions={
            <RegisterDisplayMenu<SupplierSortKey, OptionalSupplierColumn>
              sortKey={sortKey}
              direction={direction}
              options={SUPPLIER_SORT_OPTIONS}
              onSortChange={(key, next) =>
                setSort(`${key}_${next}` as SupplierSort)
              }
              columns={columnOptions}
              hiddenColumns={hidden}
              onToggleColumn={toggleColumn}
            />
          }
          filters={{
            appliedCount: search.type ? 1 : 0,
            onClear: () => onSearchChange({ type: undefined }),
            children: (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="supplier-type-filter">Type</FieldLabel>
                  <AppSelect
                    id="supplier-type-filter"
                    placeholder="Any type"
                    clearLabel="Any type"
                    value={search.type ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        type: SUPPLIER_TYPES.find((type) => type === value),
                      })
                    }
                    options={TYPE_OPTIONS}
                  />
                </Field>
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More supplier actions"
          moreActions={[
            download,
            ...(canImport
              ? [
                  {
                    label: "Import CSV or Excel",
                    onSelect: () => setImportOpen(true),
                  },
                ]
              : []),
          ]}
          primaryAction={
            canAdd
              ? { label: "Add supplier", shortLabel: "Add", onClick: openAdd }
              : null
          }
        />
        <section
          aria-label={archived ? "Archived suppliers" : "Suppliers"}
          className="flex min-w-0 flex-col gap-4 pt-4"
          data-view={view}
        >
          <SupplierList
            query={query}
            page={search.page ?? 1}
            onPageChange={(page) => onSearchChange(pageSearchPatch(page))}
            columns={columns}
            empty={
              <SuppliersEmpty
                archived={archived}
                filtered={filtered}
                onClearFilters={clearFilters}
              />
            }
            selectedId={search.supplier}
            onOpen={openRow}
            columnMenu={columnMenu}
          />
        </section>
      </Tabs>
      <SupplierSideSheet
        partyId={search.supplier ?? addedId ?? undefined}
        row={sheetRow}
        sheetLayout={sheetLayout}
        onClose={() => {
          setAdding(false)
          setAddedId(null)
          onSearchChange({ supplier: undefined })
        }}
        adding={canAdd && adding}
        onAdded={(partyId) => {
          setAdding(false)
          setAddedId(partyId)
          setText("")
          onSearchChange({
            view: undefined,
            q: undefined,
            type: undefined,
            supplier: partyId,
          })
          toast.success("Supplier saved.")
        }}
      />
      {canImport ? (
        <PartyImportSheet
          open={importOpen}
          onOpenChange={setImportOpen}
          onCommitted={async () => {
            await queryClient.invalidateQueries({ queryKey: keys.parties })
          }}
        />
      ) : null}
    </div>
  )
}

function SupplierList({
  query,
  page,
  onPageChange,
  columns,
  empty,
  selectedId,
  onOpen,
  columnMenu,
}: {
  query: SupplierRegisterQuery
  page: number
  onPageChange: (page: number) => void
  columns: RecordsTableColumn<Party>[]
  empty: ReactNode
  selectedId: string | undefined
  onOpen: (row: Party) => void
  columnMenu: RecordsTableColumnMenu
}) {
  const size = useTablePageSize(PAGE_SIZE_STORAGE_KEY)
  const register = useSupplierRegisterPage(query, { page, onPageChange, size })
  return (
    <RegisterList
      register={register}
      columns={columns}
      caption={query.archived ? "Archived suppliers" : "Suppliers"}
      empty={empty}
      selectedId={selectedId}
      onOpen={onOpen}
      sort={splitSort(query.sort)}
      columnMenu={columnMenu}
      recovery="Suppliers could not be loaded. Check the connection and try again."
    />
  )
}

function SuppliersEmpty({
  archived,
  filtered,
  onClearFilters,
}: {
  archived: boolean
  filtered: boolean
  onClearFilters: () => void
}) {
  const title = filtered
    ? archived
      ? "No matching archived suppliers"
      : "No matching suppliers"
    : archived
      ? "No archived suppliers"
      : "No suppliers yet"
  const description = filtered
    ? "Try another name, contact, phone, email or type."
    : archived
      ? "Archived suppliers appear here."
      : "Add the companies and people you buy stock from."
  // Add supplier stays the header's one primary action (DESIGN layout).
  return (
    <RegisterEmpty
      icon={DeliveryTruck01Icon}
      title={title}
      description={description}
      filtered={filtered}
      onClearFilters={onClearFilters}
    />
  )
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
function supplierColumns(
  onOpen: (row: Party) => void
): Record<SupplierColumn, RecordsTableColumn<Party>> {
  return {
    name: {
      id: "name",
      header: "Supplier",
      sortKey: "name",
      cell: (row) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
          <PartyAvatar party={row} size="sm" />
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="max-w-full min-w-0 shrink whitespace-nowrap"
            aria-label={`Show ${row.display_name}`}
            title={row.display_name}
            onClick={() => onOpen(row)}
          >
            <bdi className="min-w-0 truncate">{row.display_name}</bdi>
          </Button>
          {row.is_customer ? (
            <Badge variant="outline" className="max-xl:hidden">
              Also a customer
            </Badge>
          ) : null}
        </span>
      ),
    },
    type: {
      id: "type",
      header: "Type",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => typeLabel(row),
    },
    // The one fact a phone keeps beside the name: how to reach them.
    phone: {
      id: "phone",
      header: "Mobile",
      hideable: true,
      exportValue: (row) =>
        contactList(row.phone, row.extra_phones, formatPhone),
      cell: (row) => (
        <ContactListCell
          main={row.phone}
          extras={row.extra_phones}
          format={formatPhone}
        />
      ),
    },
    email: {
      id: "email",
      header: "Email",
      hideable: true,
      hideOnMobile: true,
      exportValue: (row) => contactList(row.email, row.extra_emails),
      cell: (row) => (
        <ContactListCell main={row.email} extras={row.extra_emails} />
      ),
    },
    legal: {
      id: "legal",
      header: "Legal name",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.legal_name} />,
    },
    contact: {
      id: "contact",
      header: "Contact person",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.contact_name} />,
    },
    role: {
      id: "role",
      header: "Job title",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.contact_role} />,
    },
    contactPhone: {
      id: "contactPhone",
      header: "Contact mobile",
      hideable: true,
      hideOnMobile: true,
      exportValue: (row) =>
        contactList(row.contact_phone, row.contact_extra_phones, formatPhone),
      cell: (row) => (
        <ContactListCell
          main={row.contact_phone}
          extras={row.contact_extra_phones}
          format={formatPhone}
        />
      ),
    },
    contactEmail: {
      id: "contactEmail",
      header: "Contact email",
      hideable: true,
      hideOnMobile: true,
      exportValue: (row) =>
        contactList(row.contact_email, row.contact_extra_emails),
      cell: (row) => (
        <ContactListCell
          main={row.contact_email}
          extras={row.contact_extra_emails}
        />
      ),
    },
    location: {
      id: "location",
      header: "Location",
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        row.map_url ? (
          <TextCell value={mapLinkLabel(row.map_url, row.address).label} />
        ) : (
          "—"
        ),
    },
    address: {
      id: "address",
      header: "Address",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.address} />,
    },
    about: {
      id: "about",
      header: "About",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.notes} />,
    },
    terms: {
      id: "terms",
      header: "Pay within",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => termsText(row.effective_supplier_payment_terms_days),
    },
    added: {
      id: "added",
      header: "Added",
      sortKey: "added",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatPostedOn(row.created_at),
    },
  }
}
