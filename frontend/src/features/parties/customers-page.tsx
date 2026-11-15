import { useCallback, useContext, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { UserGroupIcon } from "@hugeicons/core-free-icons"

import {
  customLanes,
  serverRuleColumns,
  useCustomProperties,
} from "@/components/database/database-custom-properties"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import {
  viewRules,
  type DatabaseRowDetail,
  type DatabaseView,
} from "@/components/database/database-model"
import type { DatabaseEmptyWords } from "@/components/database/use-database-register-page"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { fetchCustomerGroups } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { CustomerRegisterRow } from "@/lib/types"
import { keepFirstByKey, servedColumnsKey } from "@/lib/utils"

import {
  CUSTOMER_VIEWS_STORAGE_KEY,
  DEFAULT_CUSTOMER_VIEWS,
  customerColumns,
  customerFace,
  customerFilters,
  customerGroups,
  customerQueryOf,
  customerRuleServed,
} from "./customer-database"
import { CustomerGroupsSheet } from "./customer-groups-sheet"
import {
  CUSTOMER_BOARD_PAGE_SIZE,
  customerRegisterKey,
  fetchCustomerPage,
  type CustomerRegisterQuery,
} from "./customer-register-query"
import {
  CUSTOMER_BALANCES,
  CUSTOMER_TYPES,
  type CustomersSearch,
} from "./customer-register-search"
import { CustomerSideSheet } from "./customer-side-sheet"
import { PartyImportSheet } from "./party-import-sheet"
import { PARTY_SEARCH_PLACEHOLDER } from "./party-database"
import type { PartyFieldEdit } from "./party-request"
import { CustomerDocumentsDetail } from "./party-row-details"
import {
  CUSTOMER_LAYOUT_STORAGE_KEY,
  savePartyField,
} from "./party-sheet-model"

const customerId = (row: CustomerRegisterRow) => row.id
/** A customer row unfolds to the customer's documents. */
const CUSTOMER_DOCUMENTS_DETAIL: DatabaseRowDetail<CustomerRegisterRow> = {
  noun: ["document", "documents"],
  render: (row) => <CustomerDocumentsDetail partyId={row.id} />,
}
const customerName = (row: CustomerRegisterRow) => row.display_name
const customerInactive = (row: CustomerRegisterRow) => !row.is_active
const customerActive = (row: CustomerRegisterRow) => row.is_active
const archivedView = (view: DatabaseView) =>
  view.filters.status?.[0] === "archived"

/** The Status board's lanes: each loads active or archived customers. */
function statusLane(query: CustomerRegisterQuery, archived: boolean) {
  return query.statusChosen && query.archived !== archived
    ? null
    : { ...query, archived, statusChosen: true }
}

/**
 * `/customers`: the customer register on the shared database page
 * (`DatabaseRegisterPage`). The server does the search, the filters and
 * rules it supports (built-in and the shop's own properties) and the first
 * sort key; other rules and later keys order the loaded rows, marked
 * "loaded rows only". Balance, Type, Status and select-property boards
 * load each lane's own pages. Names and contact
 * details edit in place. The URL keeps the search and the open customer.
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
  // Adding and changing follow the per-person contacts permission (import
  // stays with the books roles); customer groups are pricing.
  const canAdd = can(user, "party_write")
  const canImport = books && canAdd
  const canManageGroups = books && can(user, "catalog_write")
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const newSale = useContext(NewSaleContext)
  const [groupsOpen, setGroupsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const groupsQuery = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: books,
  })
  // Active groups, plus a retired one while the view still filters by it.
  const allGroups = groupsQuery.data
  const groupOptions = useMemo(
    () =>
      books
        ? (allGroups ?? [])
            .filter((group) => group.is_active)
            .map((group) => ({ value: group.id, label: group.name }))
        : null,
    [books, allGroups]
  )
  const viewGroupOptions = useCallback(
    (view: DatabaseView) => {
      if (!books) return null
      const chosen = view.filters.group ?? []
      return (allGroups ?? [])
        .filter((group) => group.is_active || chosen.includes(group.id))
        .map((group) => ({ value: group.id, label: group.name }))
    },
    [books, allGroups]
  )
  const save = useCallback(
    (row: CustomerRegisterRow, edit: PartyFieldEdit) =>
      savePartyField(queryClient, row, edit, "customer"),
    [queryClient]
  )
  const builtIn = useMemo(
    () => customerColumns({ canEdit: canAdd, groupOptions, save }),
    [canAdd, groupOptions, save]
  )
  // The shop's own properties follow the built-in columns.
  const custom = useCustomProperties({
    kind: "customer",
    noun: "customers",
    columns: builtIn,
    rowId: customerId,
    canWrite: canAdd,
    editable: customerActive,
  })
  const columns = custom.columns
  // Each view's columns, with `serverFilter` on those whose rules the
  // server applies; kept per set of served columns so they stay stable.
  const viewColumns = useMemo(() => {
    const keep = keepFirstByKey<typeof columns>(servedColumnsKey)
    return (view: DatabaseView) =>
      keep(serverRuleColumns(columns, view, customerRuleServed))
  }, [columns])
  const byView = useCallback(
    (view: DatabaseView) => ({ columns: viewColumns(view) }),
    [viewColumns]
  )
  const lanes = useMemo(
    () => ({
      ...customLanes<CustomerRegisterRow, CustomerRegisterQuery>(custom.groups),
      balance: (query: CustomerRegisterQuery, option: { value: string }) =>
        !query.balance.length ||
        query.balance.some((state) => state === option.value)
          ? {
              ...query,
              balance: CUSTOMER_BALANCES.filter(
                (state) => state === option.value
              ),
            }
          : null,
      type: (query: CustomerRegisterQuery, option: { value: string }) =>
        !query.type || query.type === option.value
          ? {
              ...query,
              type: CUSTOMER_TYPES.find((type) => type === option.value),
            }
          : null,
      status: (query: CustomerRegisterQuery, option: { value: string }) =>
        statusLane(query, option.value === "archived"),
    }),
    [custom.groups]
  )
  const filters = useCallback(
    (view: DatabaseView) => customerFilters(viewGroupOptions(view)),
    [viewGroupOptions]
  )
  const groups = useCallback(
    (view: DatabaseView) => [
      ...customerGroups({
        canEdit: canAdd,
        groupOptions: viewGroupOptions(view),
        save,
      }),
      ...custom.groups,
    ],
    [canAdd, viewGroupOptions, save, custom.groups]
  )

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Customers",
        icon: UserGroupIcon,
        moreLabel: "More customer actions",
        noun: ["customer", "customers"],
        label: (view) =>
          archivedView(view) ? "Archived customers" : "Customers",
        views: {
          storageKey: CUSTOMER_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_CUSTOMER_VIEWS,
          firstGroup: "balance",
        },
        columns,
        byView,
        addProperty: custom.addNew,
        filters,
        groups,
        rowId: customerId,
        detail: CUSTOMER_DOCUMENTS_DETAIL,
        rowLabel: customerName,
        face: customerFace,
        rowMuted: customerInactive,
        search: {
          label: "Search customers",
          placeholder: PARTY_SEARCH_PLACEHOLDER,
        },
        source: {
          kind: "paged",
          queryOf: (view, settled) =>
            customerQueryOf(view, settled, books, viewColumns(view)),
          queryKey: customerRegisterKey,
          fetchPage: fetchCustomerPage,
          lanes,
          lanePageSize: CUSTOMER_BOARD_PAGE_SIZE,
        },
        empty: {
          icon: UserGroupIcon,
          words: ({ searched, view }) => {
            const query = customerQueryOf(view, "", books, viewColumns(view))
            const filtered = Boolean(
              searched ||
              query.balance.length ||
              query.type ||
              query.group ||
              viewRules(view).length
            )
            return customersEmptyWords(query.archived, filtered, canAdd)
          },
          // Clear filters keeps the Active or Archived choice.
          keepFilters: (view): Record<string, string[]> =>
            view.filters.status ? { status: view.filters.status } : {},
        },
        loadError: {
          title: "Customers could not be loaded",
          recovery: "Check the connection and try again.",
        },
      }}
      url={{ search, onChange: onSearchChange }}
      legacy={[
        {
          // A record's Back to archived customers.
          when: (current) => current.view === "archived",
          view: archivedView,
          drop: { view: undefined },
        },
      ]}
      record={{
        key: "customer",
        layoutStorageKey: CUSTOMER_LAYOUT_STORAGE_KEY,
        // Full page opens the customer's page as a new step, so Back
        // returns to this register as it was left.
        fullPage: {
          open: (row) =>
            void navigate({
              to: "/customers/$customerId",
              params: { customerId: row.id },
            }),
        },
        render: (slot) => (
          <CustomerSideSheet
            partyId={slot.id}
            row={slot.row}
            sheetLayout={slot.sheetLayout}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
            onClose={slot.onClose}
            adding={slot.adding}
            onAdded={slot.onAdded}
          />
        ),
      }}
      newRecord={{
        allowed: canAdd,
        label: "New customer",
        hiddenIn: archivedView,
        saved: "Customer saved.",
      }}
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
    >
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
    </DatabaseRegisterPage>
  )
}

function customersEmptyWords(
  archived: boolean,
  filtered: boolean,
  canAdd: boolean
): DatabaseEmptyWords {
  if (filtered)
    return {
      title: archived
        ? "No matching archived customers"
        : "No matching customers",
      description: "Try another name, phone, email, balance or type.",
      filtered,
    }
  return archived
    ? {
        title: "No archived customers",
        description: "Archived customers appear here.",
        filtered,
      }
    : {
        title: "No customers yet",
        description: "Add the people and businesses you sell to.",
        filtered,
        steps: canAdd
          ? ["onboarding.empty.customers.1", "onboarding.empty.customers.2"]
          : undefined,
      }
}
