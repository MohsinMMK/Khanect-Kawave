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
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { UserGroupIcon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { newQuoteLink } from "@/features/quotes/quote-links"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { fetchCustomerGroups, fetchParties } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { can } from "@/lib/permissions"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import {
  useRegisterTabs,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import type {
  CustomerBalance,
  CustomerRegisterRow,
  CustomerSortKey,
  PartyEntityType,
} from "@/lib/types"
import { CustomerBoard } from "./customer-board"
import { CustomerGroupsSheet } from "./customer-groups-sheet"
import { CustomerBalanceFilter } from "./customer-register-controls"
import {
  CUSTOMER_PAGE_SIZE,
  useCustomerRegisterPages,
  type CustomerRegisterQuery,
} from "./customer-register-query"
import {
  CUSTOMER_TYPES,
  DEFAULT_CUSTOMER_SORT,
  balanceSearchValue,
  customerBalanceFilters,
  customerSort,
  customerTableSort,
  customerView,
  nextCustomerSort,
  type CustomerView,
  type CustomersSearch,
} from "./customer-register-search"
import {
  CUSTOMER_COLUMNS_STORAGE_KEY,
  CUSTOMER_SORT_OPTIONS,
  CUSTOMER_TABS_STORAGE_KEY,
  CUSTOMER_VIEWS,
  DEFAULT_CUSTOMER_TABS,
  OPTIONAL_CUSTOMER_COLUMNS,
  OPTIONAL_CUSTOMER_COLUMN_IDS,
  customerBalanceLabel,
  customerTypeLabel,
  type OptionalCustomerColumn,
} from "./customer-register-views"
import { CustomerSideSheet } from "./customer-side-sheet"
import { PartyCreateSheet } from "./party-create-sheet"
import { PartyImportSheet } from "./party-import-sheet"

const TYPE_OPTIONS = CUSTOMER_TYPES.map((type) => ({
  value: type,
  label: customerTypeLabel(type),
}))

/** Overdue is recoverable, so it takes the warning tone as invoices do. */
const BALANCE_BADGE: Record<CustomerBalance, "warning" | "outline"> = {
  overdue: "warning",
  owing: "warning",
  settled: "outline",
}

/** A customer's balance state as the register and side sheet show it. */
export function CustomerBalanceBadge({ state }: { state: CustomerBalance }) {
  return (
    <Badge variant={BALANCE_BADGE[state]}>{customerBalanceLabel(state)}</Badge>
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
    OPTIONAL_CUSTOMER_COLUMN_IDS
  )
  const [sheetOpen, setSheetOpen] = useState(false)
  const [groupsOpen, setGroupsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [formKey, setFormKey] = useState(0)
  // The add sheet offers an existing record before creating a duplicate.
  // The register pages its own rows, so the full contact list loads only
  // while the add sheet is open (and stays cached after it closes).
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: canAdd && sheetOpen,
  })
  const groups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: books,
  })

  const urlQuery = search.q ?? ""
  const [text, setText] = useState(urlQuery)
  const latest = useRef({ onSearchChange, urlQuery })
  useEffect(() => {
    latest.current = { onSearchChange, urlQuery }
  })
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = text.trim()
      if (next !== latest.current.urlQuery.trim())
        latest.current.onSearchChange({ q: next || undefined })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [text])
  // Adopt a query changed from outside the page, such as a plain /customers link.
  const [previousUrlQuery, setPreviousUrlQuery] = useState(urlQuery)
  if (previousUrlQuery !== urlQuery) {
    setPreviousUrlQuery(urlQuery)
    if (urlQuery.trim() !== text.trim()) setText(urlQuery)
  }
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
  const { key: sortKey, direction } = customerTableSort(sort)

  // The register row a view handed over, so the sheet shows it at once.
  const [openedRow, setOpenedRow] = useState<CustomerRegisterRow>()
  const sheetRow =
    openedRow && openedRow.id === search.customer ? openedRow : undefined
  const openRow = useCallback(
    (row: CustomerRegisterRow) => {
      setOpenedRow(row)
      onSearchChange({ customer: row.id })
    },
    [onSearchChange]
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
    setFormKey((value) => value + 1)
    setSheetOpen(true)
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

  const rowActions = useCallback(
    (row: CustomerRegisterRow): DocumentActionGroup[] =>
      customerRowActions(row, openRow, newSale?.sellTo),
    [openRow, newSale]
  )
  const columns = useMemo(
    () =>
      customerColumns(openRow, rowActions).filter(
        (column) =>
          !columnsState.hidden.includes(column.id as OptionalCustomerColumn)
      ),
    [openRow, rowActions, columnsState.hidden]
  )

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
              hiddenColumns={columnsState.hidden}
              onToggleColumn={columnsState.toggle}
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
              query={{ ...query, balance, limit: CUSTOMER_PAGE_SIZE }}
              columns={columns}
              empty={empty}
              selectedId={search.customer}
              onOpen={openRow}
              onSortChange={(key) => setSort(nextCustomerSort(sort, key))}
            />
          )}
        </section>
      </Tabs>
      <CustomerSideSheet
        partyId={search.customer}
        row={sheetRow}
        onClose={() => onSearchChange({ customer: undefined })}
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
      {canAdd ? (
        <PartyCreateSheet
          key={formKey}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          kind="customer"
          books={books}
          existingParties={parties.data ?? []}
          onSelected={(partyId) => {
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
      ) : null}
      {canManageGroups ? (
        <CustomerGroupsSheet open={groupsOpen} onOpenChange={setGroupsOpen} />
      ) : null}
    </div>
  )
}

function CustomerList({
  query,
  columns,
  empty,
  selectedId,
  onOpen,
  onSortChange,
}: {
  query: CustomerRegisterQuery
  columns: RecordsTableColumn<CustomerRegisterRow>[]
  empty: ReactNode
  selectedId: string | undefined
  onOpen: (row: CustomerRegisterRow) => void
  onSortChange: (key: CustomerSortKey) => void
}) {
  const { pages, rows, hasMore } = useCustomerRegisterPages(query)
  return (
    <QueryGate
      isPending={pages.isPending}
      error={pages.isFetchNextPageError ? null : pages.error}
      onRetry={() => void pages.refetch()}
      recovery="Customers could not be loaded. Check the connection and try again."
    >
      {rows.length === 0 ? (
        empty
      ) : (
        <RecordsTable
          density="register"
          dividers={false}
          rows={rows}
          columns={columns}
          caption={query.archived ? "Archived customers" : "Customers"}
          emptyTitle="No customers"
          emptyDescription=""
          onRowClick={onOpen}
          selectedRowId={selectedId}
          sort={customerTableSort(query.sort)}
          onSortChange={(key) => onSortChange(key as CustomerSortKey)}
        />
      )}
      <LoadMoreRecords
        hasMore={hasMore}
        pending={pages.isFetchingNextPage}
        onLoad={() => void pages.fetchNextPage()}
        label="Load more customers"
        pendingLabel="Loading customers…"
      />
      {pages.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More customers could not be loaded. Use Load more customers to retry.
        </p>
      ) : null}
    </QueryGate>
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
      ? "Customers the owner archives leave the lists and appear here. Restore one to use it again."
      : "Add the people and businesses you sell to. Start a sale from a customer or add them during the sale."
  // Add customer stays the header's one primary action (DESIGN layout).
  const action = filtered ? (
    <Button type="button" variant="outline" onClick={onClearFilters}>
      Clear filters
    </Button>
  ) : null
  return (
    <Empty className="min-h-64" kind={filtered ? "no-results" : "nothing-yet"}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={UserGroupIcon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {title}
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}

function customerRowActions(
  row: CustomerRegisterRow,
  onOpen: (row: CustomerRegisterRow) => void,
  sellTo: ((customerId: string) => void) | undefined
): DocumentActionGroup[] {
  const sell = row.is_active
  return [
    {
      id: "record",
      actions: [
        { id: "show", label: "Show customer", onSelect: () => onOpen(row) },
        {
          id: "open",
          label: "Open full page",
          link: (
            <Link
              to="/parties/$partyId"
              params={{ partyId: row.id }}
              search={{ from: "customer" }}
            />
          ),
        },
      ],
    },
    {
      id: "sell",
      actions: sell
        ? [
            ...(sellTo
              ? [
                  {
                    id: "sale",
                    label: "New sale",
                    onSelect: () => sellTo(row.id),
                  },
                ]
              : []),
            {
              id: "invoice",
              label: "New invoice",
              link: <Link {...newInvoiceLink(row.id)} />,
            },
            {
              id: "quote",
              label: "New quote",
              link: <Link {...newQuoteLink(row.id)} />,
            },
          ]
        : [],
    },
  ]
}

function customerColumns(
  onOpen: (row: CustomerRegisterRow) => void,
  actionsFor: (row: CustomerRegisterRow) => DocumentActionGroup[]
): RecordsTableColumn<CustomerRegisterRow>[] {
  // One line per record at every width (owner direction, 18 Oct 2026):
  // narrower screens drop columns, and the side sheet holds the rest.
  return [
    {
      id: "name",
      header: "Customer",
      sortKey: "name",
      // A long name truncates within the cell, so phones keep Balance and
      // Still owed in view; the full name stays in the title and the sheet.
      cell: (row) => (
        <span className="flex max-w-32 min-w-0 items-center gap-2 sm:max-w-60 xl:max-w-96">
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
    {
      id: "phone",
      header: "Phone",
      hideOnMobile: true,
      cell: (row) =>
        row.phone ? <bdi className="whitespace-nowrap">{row.phone}</bdi> : "—",
    },
    {
      id: "email",
      header: "Email",
      hideOnMobile: true,
      hideBelowWide: true,
      cell: (row) => (row.email ? <bdi>{row.email}</bdi> : "—"),
    },
    {
      id: "group",
      header: "Group",
      hideOnMobile: true,
      hideBelowWide: true,
      cell: (row) =>
        row.customer_group_name ? (
          <span dir="auto">{row.customer_group_name}</span>
        ) : (
          "—"
        ),
    },
    {
      id: "balance",
      header: "Balance",
      kind: "status",
      cell: (row) => <CustomerBalanceBadge state={row.balance} />,
    },
    {
      id: "owed",
      header: "Still owed",
      sortKey: "owed",
      numeric: true,
      cell: (row) => <MoneyText value={row.owed} />,
    },
    {
      id: "activity",
      header: "Last activity",
      sortKey: "activity",
      hideOnMobile: true,
      cell: (row) => formatBusinessDate(row.last_activity_on),
    },
    {
      id: "added",
      header: "Added",
      sortKey: "added",
      hideOnMobile: true,
      hideBelowWide: true,
      cell: (row) => formatPostedOn(row.created_at),
    },
    {
      id: "actions",
      header: "Actions",
      kind: "actions",
      hideOnMobile: true,
      cell: (row) => (
        <DocumentActionsMenu
          trigger="row"
          label={`Actions for ${row.display_name}`}
          groups={actionsFor(row)}
        />
      ),
    },
  ]
}
