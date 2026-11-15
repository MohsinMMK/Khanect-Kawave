import { useCallback, useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { DeliveryTruck01Icon } from "@hugeicons/core-free-icons"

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
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { Party } from "@/lib/types"
import { keepFirstByKey, servedColumnsKey } from "@/lib/utils"

import { PARTY_SEARCH_PLACEHOLDER } from "./party-database"
import { PartyImportSheet } from "./party-import-sheet"
import type { PartyFieldEdit } from "./party-request"
import {
  SUPPLIER_LAYOUT_STORAGE_KEY,
  savePartyField,
} from "./party-sheet-model"
import {
  DEFAULT_SUPPLIER_VIEWS,
  SUPPLIER_VIEWS_STORAGE_KEY,
  supplierColumns,
  supplierFace,
  supplierFilters,
  supplierGroups,
  supplierQueryOf,
  supplierRuleServed,
} from "./supplier-database"
import {
  SUPPLIER_BOARD_PAGE_SIZE,
  fetchSupplierPage,
  supplierRegisterKey,
  type SupplierRegisterQuery,
} from "./supplier-register-query"
import type { SuppliersSearch } from "./supplier-search"
import { SupplierSideSheet } from "./supplier-side-sheet"
import { SupplierDocumentsDetail } from "./party-row-details"

const supplierId = (row: Party) => row.id
/** A supplier row unfolds to the supplier's documents. */
const SUPPLIER_DOCUMENTS_DETAIL: DatabaseRowDetail<Party> = {
  noun: ["document", "documents"],
  render: (row) => <SupplierDocumentsDetail partyId={row.id} />,
}
const supplierName = (row: Party) => row.display_name
const supplierInactive = (row: Party) => !row.is_active
const supplierActive = (row: Party) => row.is_active
const archivedView = (view: DatabaseView) =>
  view.filters.status?.[0] === "archived"

/** The Status board's lanes: each loads active or archived suppliers. */
function statusLane(query: SupplierRegisterQuery, archived: boolean) {
  return query.statusChosen && query.archived !== archived
    ? null
    : { ...query, archived, statusChosen: true }
}

function suppliersEmptyWords({
  searched,
  view,
}: {
  searched: boolean
  view: DatabaseView
}) {
  const archived = archivedView(view)
  const filtered =
    searched || Boolean(view.filters.type?.length) || viewRules(view).length > 0
  if (filtered)
    return {
      title: archived
        ? "No matching archived suppliers"
        : "No matching suppliers",
      description: "Try another name, contact, phone, email or type.",
      filtered,
    }
  return archived
    ? {
        title: "No archived suppliers",
        description: "Archived suppliers appear here.",
        filtered,
      }
    : {
        title: "No suppliers yet",
        description: "Add the companies and people you buy stock from.",
        filtered,
      }
}

/**
 * `/suppliers`: the supplier register on the shared database page
 * (`DatabaseRegisterPage`). The server does the search, the filters and
 * rules it supports (built-in and the shop's own properties) and the first
 * sort key; other rules and later keys order the loaded rows, marked
 * "loaded rows only". Names and contact details edit in place; the URL
 * keeps the search, the open supplier and the add request.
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
  // Adding and changing follow the per-person contacts permission (import
  // stays with the books roles).
  const canAdd = can(user, "party_write")
  const canImport = books && canAdd
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [importOpen, setImportOpen] = useState(false)

  const save = useCallback(
    (row: Party, edit: PartyFieldEdit) =>
      savePartyField(queryClient, row, edit, "supplier"),
    [queryClient]
  )
  const builtIn = useMemo(
    () => supplierColumns({ canEdit: canAdd, save, books }),
    [canAdd, save, books]
  )
  // The shop's own properties follow the built-in columns.
  const custom = useCustomProperties({
    kind: "supplier",
    noun: "suppliers",
    columns: builtIn,
    rowId: supplierId,
    canWrite: canAdd,
    editable: supplierActive,
  })
  const columns = custom.columns
  // Each view's columns, with `serverFilter` on those whose rules the
  // server applies; kept per set of served columns so they stay stable.
  const viewColumns = useMemo(() => {
    const keep = keepFirstByKey<typeof columns>(servedColumnsKey)
    return (view: DatabaseView) =>
      keep(serverRuleColumns(columns, view, supplierRuleServed))
  }, [columns])
  const byView = useCallback(
    (view: DatabaseView) => ({ columns: viewColumns(view) }),
    [viewColumns]
  )
  const filters = useMemo(() => supplierFilters(), [])
  const groups = useMemo(
    () => [...supplierGroups({ canEdit: canAdd, save }), ...custom.groups],
    [canAdd, save, custom.groups]
  )
  const lanes = useMemo(
    () => ({
      ...customLanes<Party, SupplierRegisterQuery>(custom.groups),
      type: (
        query: SupplierRegisterQuery,
        option: { value: string }
      ): SupplierRegisterQuery | null =>
        !query.type || query.type === option.value
          ? {
              ...query,
              type: option.value === "company" ? "company" : "person",
            }
          : null,
      status: (query: SupplierRegisterQuery, option: { value: string }) =>
        statusLane(query, option.value === "archived"),
    }),
    [custom.groups]
  )

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Suppliers",
        icon: DeliveryTruck01Icon,
        moreLabel: "More supplier actions",
        noun: ["supplier", "suppliers"],
        label: (view) =>
          archivedView(view) ? "Archived suppliers" : "Suppliers",
        views: {
          storageKey: SUPPLIER_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_SUPPLIER_VIEWS,
          firstGroup: "type",
        },
        columns,
        byView,
        addProperty: custom.addNew,
        filters,
        groups,
        rowId: supplierId,
        detail: SUPPLIER_DOCUMENTS_DETAIL,
        rowLabel: supplierName,
        face: supplierFace,
        rowMuted: supplierInactive,
        search: {
          label: "Search suppliers",
          placeholder: PARTY_SEARCH_PLACEHOLDER,
        },
        source: {
          kind: "paged",
          queryOf: (view, settled) =>
            supplierQueryOf(view, settled, viewColumns(view)),
          queryKey: supplierRegisterKey,
          fetchPage: fetchSupplierPage,
          lanes,
          lanePageSize: SUPPLIER_BOARD_PAGE_SIZE,
        },
        empty: {
          icon: DeliveryTruck01Icon,
          words: suppliersEmptyWords,
          // Clear filters keeps the Active or Archived choice.
          keepFilters: (view): Record<string, string[]> =>
            view.filters.status ? { status: view.filters.status } : {},
        },
        loadError: {
          title: "Suppliers could not be loaded",
          recovery: "Check the connection and try again.",
        },
      }}
      url={{ search, onChange: onSearchChange }}
      legacy={[
        {
          // A record's Back to archived suppliers.
          when: (current) => current.view === "archived",
          view: archivedView,
          drop: { view: undefined },
        },
      ]}
      record={{
        key: "supplier",
        layoutStorageKey: SUPPLIER_LAYOUT_STORAGE_KEY,
        // Full page opens the supplier's page as a new step, so Back
        // returns to this register as it was left.
        fullPage: {
          open: (row) =>
            void navigate({
              to: "/suppliers/$supplierId",
              params: { supplierId: row.id },
            }),
        },
        render: (slot) => (
          <SupplierSideSheet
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
        label: "New supplier",
        hiddenIn: archivedView,
        saved: "Supplier saved.",
      }}
      moreActions={
        canImport
          ? [
              {
                label: "Import CSV or Excel",
                onSelect: () => setImportOpen(true),
              },
            ]
          : []
      }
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
    </DatabaseRegisterPage>
  )
}
