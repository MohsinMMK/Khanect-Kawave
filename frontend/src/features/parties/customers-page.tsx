import { pageSearchPatch } from "@/lib/route-search"
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { UserGroupIcon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { announceHiddenColumn } from "@/components/records-table-notices"
import {
  ContactListCell,
  StatusDot,
  TextCell,
} from "@/components/register-cells"
import type { StatusTone } from "@/lib/status-tones"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterEmpty } from "@/components/register-empty"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { RegisterList } from "@/components/register-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { formatBusinessDate } from "@/lib/qatar"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { fetchCustomerGroups } from "@/lib/api"
import { useAuth } from "@/lib/auth"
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
import type {
  CustomerBalance,
  CustomerRegisterRow,
  CustomerSortKey,
  PartyEntityType,
} from "@/lib/types"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import { CustomerBoard } from "./customer-board"
import { CustomerGroupsSheet } from "./customer-groups-sheet"
import { CustomerBalanceFilter } from "./customer-register-controls"
import {
  collectCustomerRows,
  useCustomerRegisterPage,
  type CustomerRegisterQuery,
} from "./customer-register-query"
import { useRegisterDownload } from "@/hooks/use-register-download"
import {
  contactList,
  exportColumnsFromTable,
  numberCell,
} from "@/lib/export-table"
import { splitSort, useTablePageSize } from "@/lib/register-state"
import {
  CUSTOMER_TYPES,
  DEFAULT_CUSTOMER_SORT,
  balanceSearchValue,
  customerBalanceFilters,
  customerSort,
  customerView,
  type CustomerView,
  type CustomersSearch,
} from "./customer-register-search"
import {
  CUSTOMER_COLUMN_IDS,
  CUSTOMER_COLUMN_ORDER_STORAGE_KEY,
  CUSTOMER_COLUMNS_STORAGE_KEY,
  CUSTOMER_PAGE_SIZE_STORAGE_KEY,
  CUSTOMER_SORT_OPTIONS,
  CUSTOMER_TABS_STORAGE_KEY,
  CUSTOMER_VIEWS,
  DEFAULT_CUSTOMER_TABS,
  DEFAULT_HIDDEN_CUSTOMER_COLUMNS,
  OPTIONAL_CUSTOMER_COLUMNS,
  OPTIONAL_CUSTOMER_COLUMN_IDS,
  customerBalanceLabel,
  customerTypeLabel,
  type CustomerColumn,
  type OptionalCustomerColumn,
} from "./customer-register-views"
import { CustomerSideSheet } from "./customer-side-sheet"
import { CUSTOMER_LAYOUT_STORAGE_KEY } from "./party-sheet-model"
import { PartyAvatar } from "./party-avatar"
import { mapLinkLabel } from "./party-contact-links"
import { PartyImportSheet } from "./party-import-sheet"

const TYPE_OPTIONS = CUSTOMER_TYPES.map((type) => ({
  value: type,
  label: customerTypeLabel(type),
}))

/** Overdue is recoverable, so it takes the warning tone as invoices do. */
const BALANCE_TONE: Record<CustomerBalance, StatusTone> = {
  overdue: "warning",
  owing: "muted",
  settled: "success",
}

/** A customer's balance state as the register shows it: a dot and a word. */
function CustomerBalanceStatus({ state }: { state: CustomerBalance }) {
  return (
    <StatusDot tone={BALANCE_TONE[state]}>
      {customerBalanceLabel(state)}
    </StatusDot>
  )
}

/**
 * `/customers`: the customer register in views the viewer picks (List,
 * Board, Archived), with server search, balance, type and group filters and
 * server sort. View, search, filters, sort and the customer shown in the
 * side sheet live in the URL (defaults omitted).
 */
export function CustomersPage({
  search,
  onSearchChange,
}: {
  search: CustomersSearch
  /** Writes changed register state to the URL, replacing history. */
  onSearchChange: (patch: Partial<CustomersSearch>) => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  // Adding follows the per-person contacts permission (import stays with
  // the books roles); customer groups are pricing.
  const canAdd = can(user, "party_write")
  const canImport = books && canAdd
  const canManageGroups = books && can(user, "catalog_write")
  const queryClient = useQueryClient()
  const newSale = useContext(NewSaleContext)
  const view = customerView(search)
  const tabs = useRegisterTabs(
    CUSTOMER_TABS_STORAGE_KEY,
    CUSTOMER_VIEWS,
    DEFAULT_CUSTOMER_TABS
  )
  const columnsState = useStoredHiddenColumns(
    CUSTOMER_COLUMNS_STORAGE_KEY,
    OPTIONAL_CUSTOMER_COLUMN_IDS,
    DEFAULT_HIDDEN_CUSTOMER_COLUMNS
  )
  const columnOrder = useStoredColumnOrder(
    CUSTOMER_COLUMN_ORDER_STORAGE_KEY,
    CUSTOMER_COLUMN_IDS
  )
  const [groupsOpen, setGroupsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  // Add customer opens the customer sheet on its add form. A saved customer
  // is shown from its id at once, while the address catches up, so the
  // sheet turns into the profile without closing.
  const [adding, setAdding] = useState(false)
  const [addedId, setAddedId] = useState<string | null>(null)
  if (addedId && search.customer === addedId) setAddedId(null)
  // The section menu's Add customer arrives as `create`: open the add form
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
      searchChangeRef.current({ create: undefined, customer: undefined })
    })
    return () => {
      active = false
    }
  }, [createRequested])
  const groups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: books,
  })

  const urlQuery = search.q ?? ""
  const [text, setText] = useUrlSearchText(urlQuery, (q) =>
    onSearchChange({ q })
  )
  const settledSearch = urlQuery.trim()

  const balance = customerBalanceFilters(search)
  const groupOptions = useMemo(
    () =>
      (groups.data ?? [])
        .filter((group) => group.is_active || group.id === search.group)
        .map((group) => ({ value: group.id, label: group.name })),
    [groups.data, search.group]
  )
  // A group filter applies only for the books roles, who can see groups.
  const group = books ? search.group : undefined
  const groupName =
    groups.data?.find((item) => item.id === group)?.name ?? "Chosen group"
  const sort = customerSort(search)
  const { key: sortKey, direction } = splitSort(sort)

  // The register row a view handed over, so the sheet shows it at once.
  const [openedRow, setOpenedRow] = useState<CustomerRegisterRow>()
  const sheetRow =
    openedRow && openedRow.id === search.customer ? openedRow : undefined
  // With the Full page layout a row opens the customer's page as a new
  // step, so Back returns to this register as it was left.
  const navigate = useNavigate()
  const sheetLayout = useSheetLayout(CUSTOMER_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const { fullPage } = sheetLayout
  const openRow = useCallback(
    (row: CustomerRegisterRow) => {
      if (fullPage) {
        void navigate({
          to: "/customers/$customerId",
          params: { customerId: row.id },
        })
        return
      }
      setOpenedRow(row)
      onSearchChange({ customer: row.id })
    },
    [fullPage, navigate, onSearchChange]
  )

  function openView(next: CustomerView) {
    onSearchChange({ view: next === "list" ? undefined : next })
  }

  function setBalance(next: CustomerBalance[]) {
    onSearchChange({ balance: balanceSearchValue(next) })
  }

  function setSort(next: typeof sort) {
    onSearchChange({ sort: next === DEFAULT_CUSTOMER_SORT ? undefined : next })
  }

  function clearFilters() {
    setText("")
    onSearchChange({
      q: undefined,
      balance: undefined,
      type: undefined,
      group: undefined,
    })
  }

  function openAdd() {
    setAddedId(null)
    setAdding(true)
    if (search.customer) onSearchChange({ customer: undefined })
  }

  const query: Omit<CustomerRegisterQuery, "balance" | "limit"> = {
    archived: view === "archived",
    settledSearch,
    type: search.type,
    group,
    sort,
  }
  const filtered = Boolean(
    settledSearch || balance.length || search.type || group
  )

  const chips = [
    ...balance.map((state) => ({
      key: `balance-${state}`,
      kind: "Balance",
      label: customerBalanceLabel(state),
      clearLabel: `Clear ${customerBalanceLabel(state).toLocaleLowerCase()} filter`,
      onClear: () => setBalance(balance.filter((item) => item !== state)),
    })),
    ...(search.type
      ? [
          {
            key: "type",
            kind: "Type",
            label: customerTypeLabel(search.type),
            clearLabel: "Clear type filter",
            onClear: () => onSearchChange({ type: undefined }),
          },
        ]
      : []),
    ...(group
      ? [
          {
            key: "group",
            kind: "Group",
            label: groupName,
            clearLabel: "Clear group filter",
            onClear: () => onSearchChange({ group: undefined }),
          },
        ]
      : []),
  ]

  const { hidden, toggle: toggleColumn } = columnsState
  const { order, move: moveColumn } = columnOrder
  const shownIds = useMemo(
    () => order.filter((id) => !hidden.includes(id as OptionalCustomerColumn)),
    [order, hidden]
  )
  const columns = useMemo(() => {
    const byId = customerColumns(openRow)
    return shownIds.map((id) => byId[id])
  }, [openRow, shownIds])
  const download = useRegisterDownload({
    name: view === "archived" ? "Archived customers" : "Customers",
    columns: useMemo(() => exportColumnsFromTable(columns), [columns]),
    load: (limit) => collectCustomerRows({ ...query, balance }, limit),
  })
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setSort(
        next ? `${key as CustomerSortKey}_${next}` : DEFAULT_CUSTOMER_SORT
      ),
    onMove: (id, offset) => moveColumn(id as CustomerColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalCustomerColumn
      toggleColumn(column, false)
      announceHiddenColumn(
        OPTIONAL_CUSTOMER_COLUMNS.find((item) => item.id === column)?.label ??
          "Column",
        () => toggleColumn(column, true)
      )
    },
  }

  const empty = (
    <CustomersEmpty
      archived={view === "archived"}
      filtered={filtered}
      onClearFilters={clearFilters}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Tabs
        value={view}
        onValueChange={(value) => openView(value as CustomerView)}
      >
        <WorkspaceToolbar
          title="Customers"
          titleIcon={UserGroupIcon}
          viewRow
          view={
            <RegisterViewTabs
              label="Customer views"
              views={CUSTOMER_VIEWS}
              tabs={tabs.tabs}
              active={view}
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "customer-search",
            label: "Search customers",
            placeholder: "Find name, phone, email or contact",
            shortPlaceholder: "Search",
            value: text,
            onValueChange: setText,
          }}
          actions={
            <RegisterDisplayMenu<CustomerSortKey, OptionalCustomerColumn>
              sortKey={sortKey}
              direction={direction}
              options={CUSTOMER_SORT_OPTIONS}
              onSortChange={(key, next) => setSort(`${key}_${next}`)}
              columns={view === "board" ? undefined : OPTIONAL_CUSTOMER_COLUMNS}
              hiddenColumns={hidden}
              onToggleColumn={toggleColumn}
            />
          }
          filters={{
            appliedCount:
              balance.length + (search.type ? 1 : 0) + (group ? 1 : 0),
            onClear: () =>
              onSearchChange({
                balance: undefined,
                type: undefined,
                group: undefined,
              }),
            children: (
              <FieldGroup>
                <CustomerBalanceFilter value={balance} onChange={setBalance} />
                <Field>
                  <FieldLabel htmlFor="customer-type-filter">Type</FieldLabel>
                  <AppSelect
                    id="customer-type-filter"
                    placeholder="Any type"
                    clearLabel="Any type"
                    value={search.type ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        type: CUSTOMER_TYPES.find((type) => type === value) as
                          | PartyEntityType
                          | undefined,
                      })
                    }
                    options={TYPE_OPTIONS}
                  />
                </Field>
                {books ? (
                  <Field>
                    <FieldLabel htmlFor="customer-group-filter">
                      Group
                    </FieldLabel>
                    <AppSelect
                      id="customer-group-filter"
                      placeholder="Any group"
                      clearLabel="Any group"
                      value={group ?? ""}
                      onChange={(value) =>
                        onSearchChange({ group: value || undefined })
                      }
                      options={groupOptions}
                      disabled={!groupOptions.length}
                    />
                  </Field>
                ) : null}
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More customer actions"
          onMorePrefetch={newSale?.warmSale}
          moreActions={[
            download,
            ...(newSale
              ? [{ label: "New sale", onSelect: () => newSale.openSale() }]
              : []),
            ...(canImport
              ? [
                  {
                    label: "Import CSV or Excel",
                    onSelect: () => setImportOpen(true),
                  },
                ]
              : []),
            ...(canManageGroups
              ? [
                  {
                    label: "Customer groups",
                    onSelect: () => setGroupsOpen(true),
                  },
                ]
              : []),
          ]}
          primaryAction={
            canAdd
              ? { label: "Add customer", shortLabel: "Add", onClick: openAdd }
              : null
          }
        />
        <section
          aria-label={view === "archived" ? "Archived customers" : "Customers"}
          // Every view keeps 16px clear of the view row's rule, matching
          // the Invoices register.
          className="flex min-w-0 flex-col gap-4 pt-4"
          data-view={view}
        >
          {view === "board" ? (
            <CustomerBoard
              query={query}
              balance={balance}
              selectedId={search.customer}
              onOpen={openRow}
            />
          ) : (
            <CustomerList
              query={{ ...query, balance }}
              page={search.page ?? 1}
              onPageChange={(page) => onSearchChange(pageSearchPatch(page))}
              columns={columns}
              empty={empty}
              selectedId={search.customer}
              onOpen={openRow}
              columnMenu={columnMenu}
            />
          )}
        </section>
      </Tabs>
      <CustomerSideSheet
        partyId={search.customer ?? addedId ?? undefined}
        row={sheetRow}
        sheetLayout={sheetLayout}
        onClose={() => {
          setAdding(false)
          setAddedId(null)
          onSearchChange({ customer: undefined })
        }}
        adding={canAdd && adding}
        onAdded={(partyId) => {
          setAdding(false)
          setAddedId(partyId)
          setText("")
          onSearchChange({
            view: undefined,
            q: undefined,
            balance: undefined,
            type: undefined,
            group: undefined,
            customer: partyId,
          })
          toast.success("Customer saved.")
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
      {canManageGroups ? (
        <CustomerGroupsSheet open={groupsOpen} onOpenChange={setGroupsOpen} />
      ) : null}
    </div>
  )
}

function CustomerList({
  query,
  page,
  onPageChange,
  columns,
  empty,
  selectedId,
  onOpen,
  columnMenu,
}: {
  query: Omit<CustomerRegisterQuery, "limit">
  page: number
  onPageChange: (page: number) => void
  columns: RecordsTableColumn<CustomerRegisterRow>[]
  empty: ReactNode
  selectedId: string | undefined
  onOpen: (row: CustomerRegisterRow) => void
  columnMenu: RecordsTableColumnMenu
}) {
  const size = useTablePageSize(CUSTOMER_PAGE_SIZE_STORAGE_KEY)
  const register = useCustomerRegisterPage(query, { page, onPageChange, size })
  return (
    <RegisterList
      register={register}
      columns={columns}
      caption={query.archived ? "Archived customers" : "Customers"}
      empty={empty}
      selectedId={selectedId}
      onOpen={onOpen}
      sort={splitSort(query.sort)}
      columnMenu={columnMenu}
      recovery="Customers could not be loaded. Check the connection and try again."
    />
  )
}

function CustomersEmpty({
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
      ? "No matching archived customers"
      : "No matching customers"
    : archived
      ? "No archived customers"
      : "No customers yet"
  const description = filtered
    ? "Try another name, phone, email, balance or type."
    : archived
      ? "Archived customers appear here."
      : "Add the people and businesses you sell to."
  // Add customer stays the header's one primary action (DESIGN layout).
  return (
    <RegisterEmpty
      icon={UserGroupIcon}
      title={title}
      description={description}
      filtered={filtered}
      onClearFilters={onClearFilters}
    />
  )
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
function customerColumns(
  onOpen: (row: CustomerRegisterRow) => void
): Record<CustomerColumn, RecordsTableColumn<CustomerRegisterRow>> {
  // One line per record at every width (owner direction, 18 Oct 2026).
  // From the tablet breakpoint every column the viewer keeps shows and the
  // table scrolls sideways; phones drop to a few columns and the side sheet
  // holds the rest.
  return {
    name: {
      id: "name",
      header: "Customer",
      sortKey: "name",
      // A long name truncates within the cell, so phones keep Balance and
      // Still owed in view; the full name stays in the title and the sheet.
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
          {row.is_supplier ? (
            <Badge variant="outline" className="max-xl:hidden">
              Also a supplier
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
      cell: (row) => customerTypeLabel(row.entity_type ?? "unknown"),
    },
    phone: {
      id: "phone",
      header: "Mobile",
      hideable: true,
      hideOnMobile: true,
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
    group: {
      id: "group",
      header: "Group",
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        row.customer_group_name ? (
          <span dir="auto">{row.customer_group_name}</span>
        ) : (
          "—"
        ),
    },
    balance: {
      id: "balance",
      header: "Balance",
      hideable: true,
      kind: "status",
      cell: (row) => <CustomerBalanceStatus state={row.balance} />,
    },
    owed: {
      id: "owed",
      header: "Still owed",
      sortKey: "owed",
      hideable: true,
      numeric: true,
      exportValue: (row) => numberCell(row.owed),
      cell: (row) => <MoneyText value={row.owed} />,
    },
    overdue: {
      id: "overdue",
      header: "Overdue",
      hideable: true,
      numeric: true,
      hideOnMobile: true,
      exportValue: (row) => numberCell(row.overdue_amount),
      cell: (row) => <MoneyText value={row.overdue_amount} />,
    },
    activity: {
      id: "activity",
      header: "Last activity",
      sortKey: "activity",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatBusinessDate(row.last_activity_on),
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
